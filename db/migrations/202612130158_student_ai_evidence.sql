-- Purpose-specific approval. A provider edit invalidates prior approval, including key rotation.
create table public.ai_student_permissions(
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  student_id uuid not null references public.students(id) on delete cascade,
  provider_id uuid not null,
  provider_version integer not null check(provider_version>0),
  version integer not null check(version>0),
  settings jsonb not null check(jsonb_typeof(settings)='object'),
  unique(workspace_id,student_id,provider_id),
  foreign key(workspace_id,provider_id) references public.ai_providers(workspace_id,id) on delete cascade
);
alter table public.ai_student_permissions enable row level security;
revoke all on public.ai_student_permissions from public,crm_app,crm_worker,crm_system;
grant select,insert,update on public.ai_student_permissions to crm_app;
create policy student_ai_admin on public.ai_student_permissions for all to crm_app
 using(public.ai_actor_role(workspace_id) in ('ADMIN','SUPER_ADMIN') and current_setting('app.aal',true)='aal2'
   and exists(select 1 from public.students s where s.id=student_id and s.workspace_id=ai_student_permissions.workspace_id and public.student_identity_is_live(s)))
 with check(public.ai_actor_role(workspace_id) in ('ADMIN','SUPER_ADMIN') and current_setting('app.aal',true)='aal2'
   and exists(select 1 from public.students s where s.id=student_id and s.workspace_id=ai_student_permissions.workspace_id and public.student_identity_is_live(s)));

-- Approval references are restricted to administrators. The caller must independently
-- obtain this student through their normal RLS scope. Return no subject or policy text.
create function public.ai_student_permit(subject uuid, provider uuid, purpose text, alternate boolean)
returns text language sql stable security definer set search_path=pg_catalog,public as $$
 select g.id::text||'.'||g.version::text
 from public.ai_student_permissions g
 join public.students s on s.id=g.student_id and s.workspace_id=g.workspace_id
 join public.contacts c on c.id=s.person_id and c.workspace_id=g.workspace_id
 join public.ai_providers p on p.workspace_id=g.workspace_id and p.id=g.provider_id and p.version=g.provider_version
 where g.workspace_id=public.current_workspace_id() and public.ai_actor_role(g.workspace_id) is not null
 and public.staff_role_table_access('students',false) and public.contact_record_access(c.id,false)
 and public.student_identity_is_live(s) and c.archived_at is null and coalesce(c.do_not_contact_reason,'') not like 'PRIVACY_DELETION:%'
 and s.id=subject and p.id=provider and p.settings->>'dataClass'='STUDENT' and p.settings->>'enabled'='true'
 and g.settings->>'enabled'='true' and g.settings->>'fields'='education-v1' and g.settings->'routes' ? purpose
 and (not alternate or g.settings->>'fallback'='true')
 and (g.settings->>'through')::date >= (statement_timestamp() at time zone 'UTC')::date
 and g.settings->>'basis' in ('SERVICE','CONSENT','OTHER')
 and length(g.settings->>'approval')>=3 and length(g.settings->>'region')>=2
 and length(g.settings->>'deletion')>=3 and length(g.settings->>'safeguards')>=3
 and (g.settings->>'retentionDays')::int between 0 and 30
$$;
revoke all on function public.ai_student_permit(uuid,uuid,text,boolean) from public;
grant execute on function public.ai_student_permit(uuid,uuid,text,boolean) to crm_app;

-- Keep the existing expiring draft and usage ledger. The source ticket is encrypted.
alter table public.ai_platform_runs add column student_submission text;
create index ai_student_expiry on public.ai_platform_runs(expires_at)
 where module='STUDENTS' and source_contact_id is not null;

create function public.student_ai_scrub_run() returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
 if new.module='STUDENTS' and (new.source_contact_id is null or new.state in ('CANCELLED','FAILED')
     or new.decision='REJECTED' or new.expires_at<=clock_timestamp()
     or (tg_op='UPDATE' and old.output_envelope is not null and new.output_envelope is null)) then
   new.source_revision:=null;
   new.source_contact_id:=null;
   new.output_envelope:=null;
   new.student_submission:=null;
 end if;
 return new;
end $$;
revoke all on function public.student_ai_scrub_run() from public;
create trigger student_ai_scrub before insert or update on public.ai_platform_runs for each row execute function public.student_ai_scrub_run();

create function public.student_ai_forget() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare person uuid; ws uuid;
begin
 if tg_table_name='contacts' then person:=old.id; ws:=old.workspace_id;
 else person:=old.person_id; ws:=old.workspace_id; end if;
 update public.ai_platform_runs set source_contact_id=null
   where workspace_id=ws and module='STUDENTS' and source_contact_id=person;
 delete from public.ai_student_permissions g using public.students s
   where g.workspace_id=ws and s.id=g.student_id and s.person_id=person;
 return old;
end $$;
revoke all on function public.student_ai_forget() from public;
create trigger student_ai_archive after update of archived_at,identity_revoked_at,person_id on public.students
 for each row when(old.archived_at is distinct from new.archived_at or old.identity_revoked_at is distinct from new.identity_revoked_at
    or old.person_id is distinct from new.person_id) execute function public.student_ai_forget();
create trigger student_ai_delete before delete on public.students for each row execute function public.student_ai_forget();
create trigger student_ai_contact after update of archived_at,do_not_contact_reason on public.contacts
 for each row when(old.archived_at is distinct from new.archived_at or
   (new.do_not_contact_reason like 'PRIVACY_DELETION:%' and old.do_not_contact_reason is distinct from new.do_not_contact_reason))
 execute function public.student_ai_forget();

alter function public.academic_privacy_records(uuid,uuid) rename to academic_privacy_before_student_ai;
revoke all on function public.academic_privacy_before_student_ai(uuid,uuid) from public,crm_worker;
create function public.academic_privacy_records(job_id uuid,token uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare checked jsonb;
begin
 checked:=public.academic_privacy_before_student_ai(job_id,token);
 return checked||jsonb_build_object('studentProcessing',coalesce((
  select jsonb_agg(jsonb_build_object('id',g.id,'purposes',g.settings->'routes','region',g.settings->>'region',
   'basis',g.settings->>'basis','retentionDays',g.settings->'retentionDays','through',g.settings->>'through','enabled',g.settings->'enabled'))
  from public.generated_jobs j join public.students s on s.workspace_id=j.workspace_id and s.person_id=(j.parameters->>'contactId')::uuid
  join public.ai_student_permissions g on g.workspace_id=j.workspace_id and g.student_id=s.id where j.id=job_id),'[]'::jsonb),
  'studentAnalysis',coalesce((
  select jsonb_agg(jsonb_build_object('id',r.id,'purpose',r.route_key,'requested',r.created_at,'expires',r.expires_at,'decision',r.decision))
  from public.generated_jobs j join public.ai_platform_runs r on r.workspace_id=j.workspace_id and r.source_contact_id=(j.parameters->>'contactId')::uuid
   where j.id=job_id and r.module='STUDENTS' and r.expires_at>now()),'[]'::jsonb));
end $$;
revoke all on function public.academic_privacy_records(uuid,uuid) from public;
grant execute on function public.academic_privacy_records(uuid,uuid) to crm_worker;
