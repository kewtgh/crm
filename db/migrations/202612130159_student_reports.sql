-- The approved document is a frozen, independently reviewed projection. No access
-- keys, original notes, AI envelopes or portal invitation identities in the document.
alter table public.ai_student_permissions add constraint report_processing_reference check (
 not (settings->'routes' ? 'student.report.draft') or
 (coalesce(settings->>'reportApproval','') ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{2,79}$'
 and settings->>'reportApproval' is distinct from settings->>'approval'));

create table public.student_reports(
 id uuid primary key, workspace_id uuid not null references public.workspaces on delete cascade,
 student_id uuid not null references public.students on delete cascade,
 enrollment_id uuid, case_id uuid, placement_id uuid,
 previous_id uuid unique references public.student_reports on delete cascade,
 version integer not null check(version>0), revision integer not null default 1,
 status text not null check(status in ('DRAFT','IN_REVIEW','APPROVED','PUBLISHED','WITHDRAWN','SUPERSEDED')),
 document jsonb not null, sources jsonb not null, fingerprint text not null,
 independent boolean not null, author_id uuid not null, editor_id uuid not null,
 reviewer_id uuid, reviewed_at timestamptz, publisher_id uuid, published_at timestamptz,
 ai_assisted boolean not null default false, reason text, withdrawal text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(workspace_id,id)
);
create index student_reports_subject on public.student_reports(workspace_id,student_id,updated_at desc);
create index student_reports_stage on public.student_reports(workspace_id,status,updated_at desc);
create table public.report_grants(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null, report_id uuid not null,
 foreign key(workspace_id,report_id) references public.student_reports(workspace_id,id) on delete cascade,
 recipient_id uuid not null references public.contacts on delete cascade,
 relationship_id uuid not null, relationship_revision integer not null, basis text not null,
 issued_by uuid not null, created_at timestamptz not null default now(), expires_at timestamptz not null,
 link_hash text unique, attempts int not null default 0, challenge_hash text, session_hash text unique,
 challenge_until timestamptz, verifier_id uuid, verified_at timestamptz, method text, session_until timestamptz,
 opened_at timestamptz, acknowledged_at timestamptz, revoked_at timestamptz, revoked_by uuid,
 message_id uuid, unique(workspace_id,id)
);
create index report_grants_contact on public.report_grants(recipient_id);
create unique index report_grants_live on public.report_grants(report_id,recipient_id) where revoked_at is null;
create index report_grants_record on public.report_grants(report_id);
create table public.report_feedback(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null, grant_id uuid not null,
 foreign key(workspace_id,grant_id) references public.report_grants(workspace_id,id) on delete cascade,
 request_id uuid not null, kind text not null check(kind in ('QUESTION','COMMENT','CORRECTION','NEXT_STAGE')),
 body text not null check(length(trim(body)) between 1 and 1500),created_at timestamptz not null default now(),
 task_id uuid unique, handled_by uuid, handled_at timestamptz, unique(grant_id,request_id)
);
-- RLS also protects report indexes and any read of a previously authorized draft.
create function public.report_manager() returns boolean language sql stable as $$
 select current_setting('app.aal',true)='aal2' and public.ai_actor_role(public.current_workspace_id())
   in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER')
$$;
create function public.report_visible(r public.student_reports) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select r.workspace_id=public.current_workspace_id() and public.ai_actor_role(r.workspace_id) is not null
 and public.staff_role_table_access('students',false) and public.education_business_student_access(r.student_id,true)
 and (r.enrollment_id is null or exists(select 1 from public.student_enrollments e where e.id=r.enrollment_id
  and e.student_id=r.student_id and public.student_enrollment_access(to_jsonb(e),false)))
 and (r.case_id is null or public.student_success_parent_access(r.case_id,false))
 and not exists(select 1 from jsonb_to_recordset(r.sources) as s(id uuid,kind text,stage uuid,"caseId" uuid)
  where (s.stage is not null and not exists(select 1 from public.student_enrollments e where e.id=s.stage
    and e.student_id=r.student_id and public.student_enrollment_access(to_jsonb(e),false)))
    or (s."caseId" is not null and not public.student_success_parent_access(s."caseId",false))
    or (s.kind='APPLICATION' and not exists(select 1 from public.student_applications a where a.id=s.id
      and public.student_application_access(to_jsonb(a),false)))
    or (s.kind in ('VISA','TRANSFER','MATRICULATION') and not exists(select 1 from public.student_progress_tracking j
      where j.id=s.id and public.student_progress_access(j,false))))
$$;
revoke all on function public.report_visible(public.student_reports),public.report_manager() from public;
grant execute on function public.report_visible(public.student_reports),public.report_manager() to crm_app;
alter table public.student_reports enable row level security;
alter table public.report_grants enable row level security;
alter table public.report_feedback enable row level security;
revoke all on public.student_reports,public.report_grants,public.report_feedback from public,crm_app,crm_worker,crm_system;
grant select on public.student_reports,public.report_feedback to crm_app;
grant select(id,workspace_id,report_id,recipient_id,relationship_id,relationship_revision,basis,issued_by,created_at,
 expires_at,verifier_id,verified_at,method,opened_at,acknowledged_at,revoked_at,revoked_by,message_id,challenge_until)
 on public.report_grants to crm_app;
create policy readable_report on public.student_reports for select to crm_app using(public.report_visible(student_reports));
create policy readable_grant on public.report_grants for select to crm_app using(
 public.report_manager() and public.contact_record_access(recipient_id,false)
 and exists(select 1 from public.student_reports r where r.id=report_id));
create policy readable_feedback on public.report_feedback for select to crm_app using(
 exists(select 1 from public.report_grants g where g.id=grant_id));

create function public.report_eligible(g public.report_grants) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select g.revoked_at is null and g.expires_at>clock_timestamp() and exists(
  select 1 from public.student_reports r
  join public.students s on s.id=r.student_id and s.workspace_id=r.workspace_id
  join public.contacts p on p.id=s.person_id and p.workspace_id=r.workspace_id
  join public.student_guardian_relationships l on l.student_id=s.id and l.workspace_id=r.workspace_id
  join public.contacts c on c.id=l.guardian_contact_id and c.workspace_id=r.workspace_id
  where r.id=g.report_id and r.workspace_id=g.workspace_id and r.status='PUBLISHED'
    and public.student_identity_is_live(s) and p.archived_at is null and c.archived_at is null
    and l.legal_authority and l.id=g.relationship_id and l.revision=g.relationship_revision
    and c.id=g.recipient_id and not c.do_not_contact and not p.do_not_contact
    and not exists(select 1 from public.privacy_restrictions b where b.workspace_id=r.workspace_id
      and b.contact_id in(p.id,c.id) and b.active and (b.ends_at is null or b.ends_at>now())))
$$;
revoke all on function public.report_eligible(public.report_grants) from public;
-- Serialise one student, never the workspace. The application reads sources under
-- the authenticated RLS context after acquiring this lock, including on retries.
create function public.report_lock(subject uuid, session_id uuid, request_id uuid, signature text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare ws uuid:=public.current_workspace_id(); receipt public.mutation_receipts;
begin
 if public.ai_active_session(ws,session_id) is not true or public.ai_actor_role(ws) is null
   or not public.staff_role_table_access('students',false)
   or public.education_business_student_access(subject,true) is not true or not public.lock_live_student(ws,subject,true)
   then raise exception 'REPORT_DENIED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('reports:'||subject,0));
 select * into receipt from public.mutation_receipts where workspace_id=ws and request_key='report-'||request_id;
 if found then
   if receipt.created_by is distinct from app_auth.current_user_id() or receipt.operation<>'STUDENT_REPORT'
    or receipt.result->>'hash' is distinct from signature or (receipt.result->>'student')::uuid<>subject
    then raise exception 'REPORT_CONFLICT'; end if;
   return receipt.result-'hash';
 end if;
 return null;
end $$;

create function public.commit_student_report(cmd jsonb,session_id uuid,signature text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id();
 subject uuid:=(cmd->>'studentId')::uuid; target uuid:=(cmd->>'id')::uuid; op text:=cmd->>'op';
 prior uuid:=(cmd->>'previousId')::uuid; req uuid:=(cmd->>'requestKey')::uuid;
 content jsonb:=cmd->'document'; scope jsonb:=cmd->'scope'; stage uuid:=(scope->>'enrollment')::uuid;
 service uuid:=(scope->>'caseId')::uuid; placement uuid:=(scope->>'placement')::uuid;
 rec public.student_reports; old_report public.student_reports; item public.report_feedback;
 g public.report_grants; rel public.student_guardian_relationships; receipt jsonb;
 thread uuid; message uuid; task uuid; deadline timestamptz;
begin
 receipt:=public.report_lock(subject,session_id,req,signature);
 if receipt is not null then return receipt||'{"replayed":true}'::jsonb; end if;
 if req is null or signature is null or op is null or target is null then raise exception 'REPORT_INVALID'; end if;
 if op not in ('save','submit','correct') and public.report_manager() is not true then raise exception 'REPORT_DENIED'; end if;
 if op='correct' or (op='save' and (cmd->>'revision')::integer=0) then
   if op='correct' then
     select * into old_report from public.student_reports r where r.id=prior and r.student_id=subject
       and public.report_visible(r) and r.status in ('PUBLISHED','WITHDRAWN') for update;
     if not found or old_report.revision is distinct from (cmd->>'revision')::integer
       or coalesce(length(trim(cmd->>'reason')),0)<3 then raise exception 'REPORT_CONFLICT'; end if;
     insert into public.student_reports(id,workspace_id,student_id,enrollment_id,case_id,placement_id,previous_id,
       version,status,document,sources,fingerprint,independent,author_id,editor_id,reason,ai_assisted)
     values(target,ws,subject,old_report.enrollment_id,old_report.case_id,old_report.placement_id,prior,
       old_report.version+1,'DRAFT',old_report.document,old_report.sources,old_report.fingerprint,old_report.independent,
       actor,actor,cmd->>'reason',old_report.ai_assisted);
   else
     insert into public.student_reports(id,workspace_id,student_id,enrollment_id,case_id,placement_id,
       version,status,document,sources,fingerprint,independent,author_id,editor_id,ai_assisted)
     values(target,ws,subject,stage,service,placement,1,'DRAFT',content,cmd->'sources',cmd->>'stamp',
       (cmd->>'independent')::boolean,actor,actor,cmd?'aiDraftKey');
   end if;
 else
   select * into rec from public.student_reports r where r.id=target and r.student_id=subject
     and public.report_visible(r) for update;
   if not found or rec.revision is distinct from (cmd->>'revision')::integer then raise exception 'REPORT_CONFLICT'; end if;
   if op in ('submit','approve','publish','grant') and rec.fingerprint is distinct from cmd->>'stamp'
     then raise exception 'REPORT_STALE'; end if;
   if op='save' and rec.status in ('DRAFT','APPROVED','IN_REVIEW') then
     if stage is distinct from rec.enrollment_id or service is distinct from rec.case_id
        or placement is distinct from rec.placement_id then raise exception 'REPORT_INVALID'; end if;
     update public.student_reports set status='DRAFT',document=content,sources=cmd->'sources',fingerprint=cmd->>'stamp',
       editor_id=actor,independent=independent or (cmd->>'independent')::boolean,
       reviewer_id=null,reviewed_at=null,ai_assisted=ai_assisted or cmd?'aiDraftKey' where id=target;
   elsif op='submit' and rec.status='DRAFT' then
     update public.student_reports set status='IN_REVIEW' where id=target;
   elsif op='approve' and rec.status='IN_REVIEW' then
     if rec.independent and (actor in (rec.author_id,rec.editor_id) or exists(select 1 from public.audit_events
       where workspace_id=ws and entity_type='STUDENT_REPORT' and entity_id=target::text and action='REPORT_SAVE' and actor_id=actor)) then raise exception 'REPORT_INDEPENDENT'; end if;
     if cmd->>'checked' is distinct from 'true' then raise exception 'REPORT_INVALID'; end if;
     update public.student_reports set status='APPROVED',reviewer_id=actor,reviewed_at=now() where id=target;
   elsif op='return' and rec.status in ('IN_REVIEW','APPROVED') then
     update public.student_reports set status='DRAFT',reviewer_id=null,reviewed_at=null where id=target;
   elsif op='withdraw' and rec.status='PUBLISHED' then
     update public.student_reports set status='WITHDRAWN',withdrawal=cmd->>'reason' where id=target;
     update public.report_grants set revoked_at=now(),revoked_by=actor where report_id=target and revoked_at is null;
   elsif (op='publish' and rec.status='APPROVED') or (op='grant' and rec.status='PUBLISHED') then
     select l.* into rel from public.student_guardian_relationships l join public.contacts c on c.id=l.guardian_contact_id
       where l.student_id=subject and l.workspace_id=ws and l.id=(cmd->>'relationship')::uuid
       and l.revision=(cmd->>'relationshipRevision')::integer and l.legal_authority and c.id=(cmd->>'recipient')::uuid
       and c.updated_at=(cmd->>'contactVersion')::timestamptz
       and public.contact_record_access(c.id,false) and c.archived_at is null for share of c,l;
     deadline:=(cmd->>'expires')::timestamptz;
     if rel.id is null or not isfinite(deadline) or deadline<=now() or deadline>now()+interval '30 days'
       or coalesce(length(trim(cmd->>'basis')),0)<3 or coalesce(cmd->>'linkHash','')!~'^[0-9a-f]{64}$'
       then raise exception 'REPORT_RECIPIENT'; end if;
     if op='publish' then
       update public.student_reports set status='PUBLISHED',published_at=now(),publisher_id=actor where id=target;
       update public.student_reports set status='SUPERSEDED',revision=revision+1,updated_at=now()
         where id=rec.previous_id and status='PUBLISHED';
       update public.report_grants set revoked_at=now(),revoked_by=actor where report_id=rec.previous_id and revoked_at is null;
     end if;
     update public.report_grants set revoked_at=now(),revoked_by=actor
       where report_id=target and recipient_id=rel.guardian_contact_id and revoked_at is null;
     insert into public.report_grants(workspace_id,report_id,recipient_id,relationship_id,relationship_revision,
       basis,issued_by,expires_at,link_hash) values(ws,target,rel.guardian_contact_id,rel.id,rel.revision,
       cmd->>'basis',actor,deadline,cmd->>'linkHash') returning * into g;
     if public.report_eligible(g) is not true then raise exception 'REPORT_RECIPIENT'; end if;
   elsif op in ('revoke','verify','notify','task','resolve') then
     select * into g from public.report_grants where report_id=target and id=(cmd->>'grantId')::uuid
       and public.contact_record_access(recipient_id,false) for update;
     if not found then raise exception 'REPORT_DENIED'; end if;
     if op='revoke' then
       update public.report_grants set revoked_at=now(),revoked_by=actor where id=g.id and revoked_at is null;
     elsif op in ('task','resolve') then
       select * into item from public.report_feedback where grant_id=g.id and id=(cmd->>'feedback')::uuid
        and handled_at is null for update;
       if not found then raise exception 'REPORT_CONFLICT'; end if;
       if op='task' then
         deadline:=(cmd->>'dueAt')::timestamptz;
         if not public.staff_role_table_access('crm_tasks',true) or not public.can_assign_crm_task(actor)
           or deadline is null or not isfinite(deadline) then raise exception 'REPORT_DENIED'; end if;
         insert into public.crm_tasks(workspace_id,title_zh,title_en,related_type,related_id,owner_id,due_at,created_by)
           values(ws,'核对报告反馈','Review report feedback','STUDENT',subject,actor,deadline,actor) returning id into task;
       end if;
       update public.report_feedback set handled_at=now(),handled_by=actor,task_id=task where id=item.id;
     elsif public.report_eligible(g) is not true then raise exception 'REPORT_RECIPIENT';
     elsif op='verify' then
       if g.challenge_until is null or g.challenge_until<=clock_timestamp() or g.verified_at is not null
         or g.challenge_hash is null or g.challenge_hash is distinct from cmd->>'challengeHash'
         or coalesce(cmd->>'method','') not in ('IN_PERSON','VERIFIED_CALLBACK') then raise exception 'REPORT_CHALLENGE'; end if;
       update public.report_grants set verified_at=now(),method=cmd->>'method',verifier_id=actor,
         session_until=least(expires_at,now()+interval '15 minutes'),link_hash=null,challenge_hash=null,challenge_until=null where id=g.id;
     elsif op='notify' then
       if g.message_id is not null or not public.communication_delivery_contact_allowed(ws,g.recipient_id,'EMAIL','SERVICE')
         then raise exception 'REPORT_RECIPIENT'; end if;
       thread:=(public.create_communication_thread(g.recipient_id,'Service update · 服务更新','EMAIL','SERVICE','report-'||g.id)).id;
       message:=(public.queue_communication_message(thread,case when rec.previous_id is null
         then 'A report is ready. Please contact your adviser for secure access. 报告已备妥，请联系顾问核验身份后查阅。'
         else 'A revised report replaces the earlier version. Contact your adviser for secure access. 报告已更正，请联系顾问核验身份后查看替代版本。' end,
         'report-notice-'||g.id)->'message'->>'id')::uuid;
       if message is null then raise exception 'REPORT_INVALID'; end if;
       update public.report_grants set message_id=message where id=g.id;
     end if;
   else raise exception 'REPORT_CONFLICT';
   end if;
   update public.student_reports set revision=revision+1,updated_at=now() where id=target;
 end if;
 select * into rec from public.student_reports where id=target;
 if public.report_visible(rec) is not true then raise exception 'REPORT_DENIED'; end if;
 receipt:=jsonb_build_object('student',subject,'id',target,'revision',rec.revision,'hash',signature);
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by)
   values(ws,'report-'||req,'STUDENT_REPORT',receipt,actor);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
   values(ws,actor,'REPORT_'||upper(op),'STUDENT_REPORT',target,jsonb_strip_nulls(jsonb_build_object(
     'revision',rec.revision,'version',rec.version,'grant',g.id,'feedback',item.id,'task',task)));
 return receipt-'hash';
end $$;
revoke all on function public.report_lock(uuid,uuid,uuid,text),public.commit_student_report(jsonb,uuid,text) from public;
grant execute on function public.report_lock(uuid,uuid,uuid,text),public.commit_student_report(jsonb,uuid,text) to crm_app;

-- Only a holder of a new device secret can retrieve a report. Link scanners
-- cannot exchange a GET or possession of the link alone for an open event.
create function public.service_report(command jsonb) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public as $$
declare g public.report_grants; op text:=command->>'op'; session_key text:=command->>'sessionHash';
 feedback_key uuid:=(command->>'requestKey')::uuid; result jsonb; entry public.report_feedback;
begin
 if coalesce(session_key,'')!~'^[0-9a-f]{64}$' then return null; end if;
 if op='pair' then
   select * into g from public.report_grants where link_hash=command->>'linkHash' for update;
   if not found or public.report_eligible(g) is not true or g.attempts>=5 or g.verified_at is not null
      or coalesce(command->>'challengeHash','')!~'^[0-9a-f]{64}$' then return null; end if;
   update public.report_grants set attempts=attempts+1,session_hash=session_key,
     challenge_hash=command->>'challengeHash',challenge_until=now()+interval '5 minutes' where id=g.id;
   return '{"paired":true}'::jsonb;
 end if;
 select * into g from public.report_grants where session_hash=session_key for update;
 if not found or public.report_eligible(g) is not true then return null; end if;
 if g.verified_at is null and g.challenge_until>clock_timestamp() and op='open' then return '{"pending":true}'::jsonb; end if;
 if g.session_until is null or g.session_until<=clock_timestamp() or g.verified_at is null then return null; end if;
 if op='open' then
   update public.report_grants set opened_at=coalesce(opened_at,now()) where id=g.id;
 elsif op='check' and g.opened_at is not null then return '{"active":true}'::jsonb;
 elsif op='exit' then
   update public.report_grants set session_hash=null,session_until=null where id=g.id;
   return '{"closed":true}'::jsonb;
 elsif op='ack' and g.opened_at is not null then
   update public.report_grants set acknowledged_at=coalesce(acknowledged_at,now()) where id=g.id returning * into g;
 elsif op='feedback' and g.opened_at is not null then
   select * into entry from public.report_feedback where grant_id=g.id and request_id=feedback_key;
   if found then
     if entry.kind is distinct from command->>'kind' or entry.body is distinct from command->>'body' then return null; end if;
   else
     if (select count(*) from public.report_feedback where grant_id=g.id)>=10 then return null; end if;
     insert into public.report_feedback(workspace_id,grant_id,request_id,kind,body)
       values(g.workspace_id,g.id,feedback_key,command->>'kind',command->>'body');
   end if;
 else return null;
 end if;
 select jsonb_build_object('document',r.document,'version',r.version,'published',r.published_at,
   'until',g.session_until,'acknowledged',g.acknowledged_at is not null,
   'responses',(select count(*) from public.report_feedback where grant_id=g.id))
 into result from public.student_reports r where r.id=g.report_id and r.status='PUBLISHED';
 return result;
end $$;
revoke all on function public.service_report(jsonb) from public;
grant execute on function public.service_report(jsonb) to crm_system;

create function public.end_report_access() returns trigger language plpgsql security definer
set search_path=pg_catalog,public as $$
declare person uuid;
begin
 if tg_table_name='student_guardian_relationships' then
   update public.report_grants set revoked_at=now() where relationship_id=old.id and revoked_at is null;
 elsif tg_table_name='students' then
   update public.report_grants set revoked_at=now() where revoked_at is null and report_id in
     (select id from public.student_reports where student_id=old.id);
 else
   if tg_table_name='contacts' then
     person:=new.id;
     if new.do_not_contact_reason like 'PRIVACY_DELETION:%' then
       delete from public.report_grants where recipient_id=person;
       delete from public.student_reports where student_id in (select id from public.students where person_id=person);
     end if;
   else person:=new.contact_id;
   end if;
   update public.report_grants set revoked_at=now() where revoked_at is null and
     (recipient_id=person or report_id in (select r.id from public.student_reports r join public.students s on s.id=r.student_id where s.person_id=person));
 end if;
 return null;
end $$;
revoke all on function public.end_report_access() from public;
create trigger report_identity after update of archived_at,identity_revoked_at,person_id,status on public.students
 for each row when(old.person_id is distinct from new.person_id or not public.student_identity_is_live(new))
 execute function public.end_report_access();
create trigger report_guardian after update or delete on public.student_guardian_relationships
 for each row execute function public.end_report_access();
create trigger report_contact after update of archived_at,do_not_contact,do_not_contact_reason,email,phone on public.contacts
 for each row when(new.archived_at is not null or new.do_not_contact or new.do_not_contact_reason like 'PRIVACY_DELETION:%'
   or old.email is distinct from new.email or old.phone is distinct from new.phone)
 execute function public.end_report_access();
create trigger report_restriction after insert or update on public.privacy_restrictions
 for each row when(new.active) execute function public.end_report_access();

-- Recheck at the durable attempt boundary, even after claim or privacy erasure.
alter function public.mark_communication_delivery_attempt_started_leased(uuid,text,uuid) rename to mark_delivery_before_reports;
revoke all on function public.mark_delivery_before_reports(uuid,text,uuid) from public,crm_worker;
create function public.mark_communication_delivery_attempt_started_leased(target_message uuid,worker_id text,token uuid)
returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare m public.communication_messages;
begin
 select * into m from public.communication_messages where id=target_message for update;
 if m.idempotency_key like 'report-notice-%' and m.delivery_status='PROCESSING' and m.lease_token=token
    and m.locked_by=worker_id and m.lease_expires_at>now() and m.last_provider_attempt_lease_token is distinct from token
    and not exists(select 1 from public.report_grants g where g.message_id=m.id and g.workspace_id=m.workspace_id
      and public.report_eligible(g) and public.communication_delivery_contact_allowed(g.workspace_id,g.recipient_id,'EMAIL','SERVICE')) then
   update public.communication_messages set delivery_status=case when outcome_may_have_been_accepted then 'UNCERTAIN' else 'FAILED' end,
    delivery_failure_code='CONSENT_REVOKED',locked_by=null,locked_at=null,lease_expires_at=null,lease_token=null,
    next_attempt_at=null,updated_at=now() where id=m.id;
   return 0;
 end if;
 return public.mark_delivery_before_reports(target_message,worker_id,token);
end $$;
revoke all on function public.mark_communication_delivery_attempt_started_leased(uuid,text,uuid) from public;
grant execute on function public.mark_communication_delivery_attempt_started_leased(uuid,text,uuid) to crm_worker;

alter function public.academic_privacy_records(uuid,uuid) rename to academic_privacy_before_reports;
revoke all on function public.academic_privacy_before_reports(uuid,uuid) from public,crm_worker;
create function public.academic_privacy_records(job_id uuid,token uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare checked jsonb; subject uuid; ws uuid;
begin
 checked:=public.academic_privacy_before_reports(job_id,token);
 select workspace_id,(parameters->>'contactId')::uuid into ws,subject from public.generated_jobs where id=job_id;
 return checked||jsonb_build_object('studentReports',coalesce((
  select jsonb_agg(jsonb_build_object('version',r.version,'status',r.status,'published',r.published_at,
    'type',r.document->>'type','from',r.document->>'from','through',r.document->>'through','facts',r.document->'facts'))
  from public.student_reports r join public.students s on s.id=r.student_id where s.person_id=subject and r.workspace_id=ws),'[]'),
  'guardianAccess',coalesce((select jsonb_agg(jsonb_build_object('issued',g.created_at,'expires',g.expires_at,
   'revoked',g.revoked_at,'opened',g.opened_at,'acknowledged',g.acknowledged_at,
   'feedback',(select jsonb_agg(jsonb_build_object('kind',f.kind,'created',f.created_at,'handled',f.handled_at))
     from public.report_feedback f where f.grant_id=g.id)))
  from public.report_grants g where g.workspace_id=ws and g.recipient_id=subject),'[]'));
end $$;
revoke all on function public.academic_privacy_records(uuid,uuid) from public;
grant execute on function public.academic_privacy_records(uuid,uuid) to crm_worker;

-- Only a reader authorized for the task, report and feedback can follow this link.
create or replace view public.student_action_task_sources with(security_invoker=true) as
 select r.task_id,r.origin,r.student_id,r.source_id,m.enrollment_id from public.student_action_task_refs r
 left join public.admission_milestones m on r.origin='MILESTONE' and m.id=r.source_id
 where r.origin<>'CASE' and (r.origin<>'MILESTONE' or m.id is not null)
 union all
 select l.task_id,p.kind,p.student_id,p.id,p.enrollment_id from public.student_progress_task_links l
 join public.student_progress_records p on p.id=l.tracking_id where not l.suspended
 union all
 select f.task_id,'REPORT',r.student_id,r.id,r.enrollment_id
 from public.report_feedback f join public.report_grants g on g.id=f.grant_id
 join public.student_reports r on r.id=g.report_id
 join public.crm_tasks t on t.id=f.task_id and t.related_type='STUDENT' and t.related_id=r.student_id and t.archived_at is null;

-- Hold mutable evidence through the re-read and decision. Assessment correction
-- uses the same per-sitting advisory lock as save_student_assessment.
create function public.lock_report_evidence(target uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare r public.student_reports; ids uuid[]; sitting uuid;
begin
 select * into r from public.student_reports doc where doc.id=target and public.report_visible(doc) for update;
 if not found then raise exception 'REPORT_DENIED'; end if;
 select array_agg(x.id) into ids from jsonb_to_recordset(r.sources) x(id uuid);
 perform 1 from public.student_enrollments where workspace_id=r.workspace_id and student_id=r.student_id
   and (id=r.enrollment_id or id in(select x.stage from jsonb_to_recordset(r.sources) x(stage uuid))) order by id for share;
 perform 1 from public.student_success_cases where workspace_id=r.workspace_id
   and (id=r.case_id or id in(select x."caseId" from jsonb_to_recordset(r.sources) x("caseId" uuid))) order by id for share;
 perform 1 from public.student_academic_records where workspace_id=r.workspace_id and id=any(ids) for share;
 perform 1 from public.student_success_goals where workspace_id=r.workspace_id and id=any(ids) for share;
 perform 1 from public.student_goal_measures where workspace_id=r.workspace_id and goal_id=any(ids) for share;
 perform 1 from public.student_success_checkins where workspace_id=r.workspace_id and id=any(ids) for share;
 perform 1 from public.student_success_interventions where workspace_id=r.workspace_id and id=any(ids) for share;
 perform 1 from public.student_success_outcomes where workspace_id=r.workspace_id and id=any(ids) for share;
 perform 1 from public.student_applications where workspace_id=r.workspace_id and id=any(ids) for share;
 perform 1 from public.student_progress_tracking where workspace_id=r.workspace_id and id=any(ids) for share;
 for sitting in select x.id from jsonb_to_recordset(r.sources) x(id uuid,kind text) where kind='ASSESSMENT' order by x.id loop
   perform pg_advisory_xact_lock(hashtextextended('assessment:'||r.workspace_id::text||sitting::text,0));
 end loop;
end $$;
revoke all on function public.lock_report_evidence(uuid) from public;
grant execute on function public.lock_report_evidence(uuid) to crm_app;
