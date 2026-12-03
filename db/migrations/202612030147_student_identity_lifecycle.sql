set search_path=public,app_auth,extensions;

-- Student is an independently created educational profile. Contact's business
-- classification never confers or removes the profile. Record affirmative review
-- separately from the recycle bin so a Contact restore cannot undo a revocation.
alter table public.students add column identity_revoked_at timestamptz;

create function public.contact_identity_is_live(c public.contacts) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select (c).archived_at is null and coalesce((c).do_not_contact_reason,'') not like 'PRIVACY_DELETION:%';
$$;
create function public.student_identity_is_live(s public.students) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select (s).archived_at is null and (s).identity_revoked_at is null and (s).status<>'ARCHIVED';
$$;
revoke all on function public.contact_identity_is_live(public.contacts),public.student_identity_is_live(public.students) from public,crm_system,crm_worker;
grant execute on function public.contact_identity_is_live(public.contacts),public.student_identity_is_live(public.students) to crm_app;

create or replace function public.contact_record_access(identity uuid,edit boolean default false) returns boolean
language sql stable security definer set search_path=public,app_auth as $$
 select exists(select 1 from public.contacts c where c.id=identity and public.contact_identity_is_live(c)
  and public.contact_owner_access(c.workspace_id,c.id,c.owner_id,edit));
$$;

create or replace view public.contact_visible_records with(security_barrier=true) as
 select c.* from public.contacts c where public.contact_identity_is_live(c)
  and public.contact_owner_access(c.workspace_id,c.id,c.owner_id,false);

alter policy contact_read_boundary on public.contacts using(
 public.contact_identity_is_live(contacts) and public.contact_owner_access(workspace_id,id,owner_id,false));
alter policy student_person_boundary on public.students using(
 public.student_identity_is_live(students) and public.contact_record_access(person_id,false));
create policy live_student_update on public.students as restrictive for update to crm_app
 using(public.student_identity_is_live(students) and public.contact_record_access(person_id,false))
 with check(public.student_identity_is_live(students) and public.contact_record_access(person_id,false));

-- Recycle and audit readers use separately authorized definer functions.
do $$declare relation text; begin
 foreach relation in array array['organizations','households','crm_tasks','products','leads'] loop
  execute format('create policy active_business_read on public.%I as restrictive for select to crm_app using(archived_at is null)',relation);
 end loop;
end $$;

-- Retain authorization to the accepted financial record. This predicate serves
-- its purchase history and grants no access to the Contact row or a new link.
create function public.historical_contact_scope(identity uuid) returns boolean
language sql stable security definer set search_path=public,app_auth as $$
 select exists(select 1 from public.contacts c where c.id=identity
  and public.contact_owner_access(c.workspace_id,c.id,c.owner_id,false));
$$;
revoke all on function public.historical_contact_scope(uuid) from public,crm_system,crm_worker;
grant execute on function public.historical_contact_scope(uuid) to crm_app;
alter policy audit_contact_boundary on public.audit_events using(
 upper(entity_type) not in ('CONTACT','CONTACTS') or entity_id is null or case
 when entity_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 then public.historical_contact_scope(entity_id::uuid) else false end);

-- Share locks conflict with a concurrent archive/update. Existing permissions
-- are checked before a newly submitted association may enter a transaction.
create function public.lock_live_contact(ws uuid,identity uuid,check_actor boolean) returns boolean
language plpgsql set search_path=public,app_auth as $$
begin
 perform 1 from public.contacts c where c.id=identity and c.workspace_id=ws and public.contact_identity_is_live(c)
  and (not check_actor or public.contact_owner_access(c.workspace_id,c.id,c.owner_id,false)) for share;
 return found;
end $$;
create function public.lock_live_student(ws uuid,identity uuid,check_actor boolean) returns boolean
language plpgsql set search_path=public,app_auth as $$
declare person uuid;
begin
 select s.person_id into person from public.students s where s.id=identity and s.workspace_id=ws
  and public.student_identity_is_live(s) for share;
 return found and public.lock_live_contact(ws,person,check_actor);
end $$;
revoke all on function public.lock_live_contact(uuid,uuid,boolean),public.lock_live_student(uuid,uuid,boolean) from public,crm_app,crm_system,crm_worker;

create function public.guard_student_profile_lifecycle() returns trigger
language plpgsql security definer set search_path=public,app_auth as $$
declare previous_status text;
begin
 if tg_op='UPDATE' and old.archived_at is not null and new.archived_at is null then
  if new.identity_revoked_at is not null then raise exception 'STUDENT_IDENTITY_REVOKED';end if;
  if not public.lock_live_contact(new.workspace_id,new.person_id,true) then raise exception 'RESTORE_CONTACT_FIRST';end if;
  -- An archived alumnus keeps the previous enrollment state. The existing row
  -- audit records it even for records archived before this migration.
  if old.status='ARCHIVED' then
   select a.before_data->>'status' into previous_status from public.audit_events a
   where a.workspace_id=old.workspace_id and a.entity_type='students' and a.entity_id=old.id::text
    and a.action='UPDATE' and a.before_data->>'archived_at' is null
    and (a.after_data->>'archived_at')::timestamptz=old.archived_at
    and a.before_data->>'status' in ('ACTIVE','ON_LEAVE','ALUMNI','WITHDRAWN')
   order by a.created_at desc,a.id desc limit 1;
   new.status:=coalesce(previous_status,'ON_LEAVE');
  else new.status:=old.status;
  end if;
 elsif public.student_identity_is_live(new) and not public.lock_live_contact(
   new.workspace_id,new.person_id,app_auth.current_user_id() is not null) then
  raise exception 'STUDENT_NOT_FOUND';
 end if;
 return new;
end $$;
revoke all on function public.guard_student_profile_lifecycle() from public,crm_app,crm_system,crm_worker;
create trigger student_profile_lifecycle before insert or update on public.students
 for each row execute function public.guard_student_profile_lifecycle();

-- Only validate new references. Existing contract, financial and audit facts and
-- the historical references they carry remain intact after the subject is archived.
create function public.guard_live_subject_links() returns trigger
language plpgsql security definer set search_path=public,app_auth as $$
declare before_row jsonb; after_row jsonb:=to_jsonb(new); field text; kind text; column_name text;
 subject uuid; enrolled_student uuid; check_actor boolean:=app_auth.current_user_id() is not null;
begin
 if tg_op='UPDATE' then before_row:=to_jsonb(old);end if;
 foreach field in array tg_argv loop
  kind:=split_part(field,':',1);column_name:=split_part(field,':',2);
  if kind='RELATED' then kind:=after_row->>'related_type';end if;
  if kind not in ('CONTACT','STUDENT','ENROLLMENT') or kind is null or after_row->>column_name is null then continue;end if;
  if tg_op='UPDATE' and new.workspace_id=old.workspace_id and after_row->>column_name is not distinct from before_row->>column_name
   and (split_part(field,':',1)<>'RELATED' or kind is not distinct from before_row->>'related_type') then continue;end if;
  subject:=(after_row->>column_name)::uuid;
  if kind='CONTACT' and not public.lock_live_contact(new.workspace_id,subject,check_actor) then raise exception 'RELATED_RECORD_UNAVAILABLE';end if;
  if kind='STUDENT' and not public.lock_live_student(new.workspace_id,subject,check_actor) then raise exception 'RELATED_RECORD_UNAVAILABLE';end if;
  if kind='ENROLLMENT' then
   select e.student_id into enrolled_student from public.student_enrollments e
    where e.workspace_id=new.workspace_id and e.id=subject and e.archived_at is null for share;
   if not found or not public.lock_live_student(new.workspace_id,enrolled_student,check_actor) then raise exception 'RELATED_RECORD_UNAVAILABLE';end if;
  end if;
 end loop;
 return new;
end $$;
revoke all on function public.guard_live_subject_links() from public,crm_app,crm_system,crm_worker;

create trigger live_subject_links before insert or update on public.household_members
 for each row execute function public.guard_live_subject_links('CONTACT:contact_id');
create trigger live_subject_links before insert or update on public.student_guardian_relationships
 for each row execute function public.guard_live_subject_links('STUDENT:student_id','CONTACT:guardian_contact_id');
create trigger live_subject_links before insert or update on public.student_academic_records
 for each row execute function public.guard_live_subject_links('STUDENT:student_id');
create trigger live_subject_links before insert or update on public.student_enrollments
 for each row execute function public.guard_live_subject_links('STUDENT:student_id');
create trigger live_subject_links before insert or update on public.student_applications
 for each row execute function public.guard_live_subject_links('ENROLLMENT:enrollment_id');
create trigger live_subject_links before insert or update on public.student_success_cases
 for each row execute function public.guard_live_subject_links('ENROLLMENT:enrollment_id');
create trigger live_subject_links before insert or update on public.student_pathways
 for each row execute function public.guard_live_subject_links('STUDENT:student_id');
create trigger live_subject_links before insert or update on public.admission_journeys
 for each row execute function public.guard_live_subject_links('STUDENT:student_id');
create trigger live_subject_links before insert or update on public.crm_tasks
 for each row execute function public.guard_live_subject_links('RELATED:related_id');
create trigger live_subject_links before insert or update on public.appointments
 for each row execute function public.guard_live_subject_links('RELATED:related_id');
create trigger live_subject_links before insert or update on public.appointment_attendees
 for each row execute function public.guard_live_subject_links('CONTACT:contact_id');
create trigger live_subject_links before insert or update on public.opportunities
 for each row execute function public.guard_live_subject_links('CONTACT:buyer_contact_id','CONTACT:primary_contact_id');
create trigger live_subject_links before insert or update on public.leads
 for each row execute function public.guard_live_subject_links('CONTACT:buyer_contact_id');
create trigger live_subject_links before insert or update on public.quotes
 for each row execute function public.guard_live_subject_links('CONTACT:buyer_contact_id','CONTACT:representative_contact_id');
create trigger live_subject_links before insert or update on public.contracts
 for each row execute function public.guard_live_subject_links('CONTACT:buyer_contact_id','CONTACT:representative_contact_id');

create policy academic_student_boundary on public.student_academic_records as restrictive for select to crm_app
 using(public.education_business_student_access(student_id,false));

CREATE OR REPLACE FUNCTION public.education_business_student_access(subject uuid, edit boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
  select exists(select 1 from public.students s join public.contacts c on c.id=s.person_id and c.workspace_id=s.workspace_id
    where s.id=subject and s.workspace_id=public.current_workspace_id() and public.student_identity_is_live(s)
      and public.contact_record_access(c.id,false)
      and (not edit or public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST','SALES_SUPPORT','OPERATIONS_MANAGER','OPERATIONS_SPECIALIST','ACADEMIC_SPECIALIST')));
$function$;

CREATE OR REPLACE FUNCTION public.update_student_profile(target_student uuid, expected_updated_at timestamp with time zone, next_student_number text, next_birth_date date, next_grade text, next_class text, next_academic_year text, next_household uuid, next_status text, next_personality_markdown text, next_learning_expectations_markdown text, next_strengths_markdown text, next_support_needs_markdown text, next_interests text[], next_learning_style text)
 RETURNS students
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
declare result public.students; normalized_status text:=upper(trim(coalesce(next_status,'')));
begin if public.current_crm_role() in ('OPERATIONS_MANAGER','OPERATIONS_SPECIALIST','ACADEMIC_SPECIALIST') and not public.import_reference_access('STUDENT',target_student,true) then raise exception 'PERMISSION_DENIED';end if;
  if public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST','SALES_SUPPORT','OPERATIONS_MANAGER','OPERATIONS_SPECIALIST','ACADEMIC_SPECIALIST')
    or normalized_status not in ('ACTIVE','ON_LEAVE','ALUMNI','WITHDRAWN','ARCHIVED')
    or nullif(trim(next_grade),'') is null or nullif(trim(next_academic_year),'') is null
    or upper(next_learning_style) not in ('UNSPECIFIED','VISUAL','AUDITORY','READ_WRITE','KINESTHETIC','MIXED') then
    raise exception 'education_update_forbidden';
  end if;
  if next_household is not null and not exists(select 1 from public.households where id=next_household and workspace_id=public.current_workspace_id() and archived_at is null)
    then raise exception 'education_household_not_found'; end if;
  if not public.education_business_student_access(target_student,true) then raise exception 'STUDENT_NOT_FOUND';end if;
  update public.students set student_number=nullif(trim(next_student_number),''),birth_date=next_birth_date,
    current_grade=trim(next_grade),current_class=trim(coalesce(next_class,'')),academic_year=trim(next_academic_year),
    household_id=next_household,status=normalized_status,personality_markdown=coalesce(next_personality_markdown,''),
    learning_expectations_markdown=coalesce(next_learning_expectations_markdown,''),strengths_markdown=coalesce(next_strengths_markdown,''),
    support_needs_markdown=coalesce(next_support_needs_markdown,''),interests=coalesce(next_interests,'{}'),
    preferred_learning_style=upper(next_learning_style),archived_at=case when normalized_status='ARCHIVED' then now() else null end,updated_at=now()
  where id=target_student and workspace_id=public.current_workspace_id() and updated_at=expected_updated_at and public.student_identity_is_live(students) returning * into result;
  if not found then raise exception 'education_version_conflict'; end if;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_contact_profile(target_contact uuid, expected_updated_at timestamp with time zone, next_name_zh text, next_name_en text, next_email text, next_phone text, next_title text, next_record_status text, next_contact_type text, next_contact_status text, next_communication_level integer, next_notes_markdown text, next_owner_id uuid, next_preferred_contact_method text, next_preferred_language text, next_acquisition_source text, next_decision_role text, next_tags text[], next_follow_up_at timestamp with time zone)
 RETURNS contacts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
declare result public.contacts;
begin
  select * into result from public.contacts where id=target_contact and workspace_id=public.current_workspace_id() for update;
  if not found or not public.contact_identity_is_live(result) or not public.can_access_owned_record(result.workspace_id,'CONTACT',result.id,result.owner_id,true)
    then raise exception 'crm_update_forbidden'; end if;
  if result.updated_at<>expected_updated_at then raise exception 'crm_version_conflict'; end if;
  if nullif(trim(next_name_zh),'') is null or nullif(trim(next_name_en),'') is null
    or (nullif(trim(next_email),'') is null and nullif(trim(next_phone),'') is null)
    or upper(next_record_status) not in ('ACTIVE','FOLLOW_UP','VERIFIED','PROTECTED','UNVERIFIED')
    or upper(next_contact_type) not in ('CONTACT','PARENT','STUDENT','SCHOOL_STAFF','INSTITUTION_HEAD','PAYER')
    or upper(next_contact_status) not in ('NEW','ATTEMPTING','CONNECTED','FOLLOW_UP','DORMANT')
    or next_communication_level not between 1 and 4
    or upper(next_preferred_contact_method) not in ('EMAIL','PHONE','SMS','WECHAT','WHATSAPP','IN_PERSON')
    or upper(next_decision_role) not in ('UNKNOWN','DECISION_MAKER','INFLUENCER','USER','GATEKEEPER','OTHER')
    then raise exception 'contact_profile_invalid'; end if;
  if next_owner_id is distinct from result.owner_id then
    if public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR') or not exists(
      select 1 from public.workspace_memberships membership where membership.workspace_id=result.workspace_id
        and membership.user_id=next_owner_id and membership.status='ACTIVE'
    ) then raise exception 'contact_owner_not_assignable'; end if;
  end if;
  update public.contacts set name_zh=trim(next_name_zh),name_en=trim(next_name_en),
    email=nullif(trim(next_email),'')::citext,phone=nullif(trim(next_phone),''),title=trim(coalesce(next_title,'')),
    status=upper(next_record_status),contact_type=upper(next_contact_type),contact_status=upper(next_contact_status),
    communication_level=next_communication_level,notes_markdown=coalesce(next_notes_markdown,''),owner_id=next_owner_id,
    preferred_contact_method=upper(next_preferred_contact_method),preferred_language=trim(coalesce(next_preferred_language,'')),
    acquisition_source=trim(coalesce(next_acquisition_source,'')),decision_role=upper(next_decision_role),
    tags=coalesce(next_tags,'{}'),next_follow_up_at=update_contact_profile.next_follow_up_at,updated_at=now()
  where id=target_contact returning * into result;
  return result;
end;
$function$;

create or replace function public.can_access_owned_record(target_workspace uuid, target_type text, target_id uuid, target_owner uuid, needs_edit boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
  select (case when target_type='CONTACT' then public.contact_owner_access(target_workspace,target_id,target_owner,needs_edit) else public.is_workspace_member(target_workspace) and (
    public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR')
    or target_owner = app_auth.current_user_id()
    or exists (
      select 1
      from public.sales_team_members manager
      join public.sales_team_members report on report.manager_member_id = manager.id
      where manager.workspace_id = target_workspace
        and manager.auth_user_id = app_auth.current_user_id()
        and manager.active and report.active
        and report.auth_user_id = target_owner
    )
    or exists (
      select 1 from public.record_collaborators c
      where c.workspace_id = target_workspace
        and c.resource_type = target_type
        and c.resource_id = target_id
        and c.user_id = app_auth.current_user_id()
        and (not needs_edit or c.access_level = 'EDIT')
    )
   ) end) and case
 when target_type='OPPORTUNITY' then not exists (
   select 1 from public.opportunities o where o.id=target_id and o.workspace_id=target_workspace
     and o.buyer_contact_id is not null and (o.archived_at is not null
       or not public.active_contact_subject_access(o.buyer_contact_id,needs_edit))
 )
 when target_type='QUOTE' then not exists(select 1 from public.quotes q where q.id=target_id and q.workspace_id=target_workspace and q.buyer_contact_id is not null and not public.historical_contact_scope(q.buyer_contact_id))
 when target_type='CONTRACT' then not exists(select 1 from public.contracts c where c.id=target_id and c.workspace_id=target_workspace and c.buyer_contact_id is not null and not public.historical_contact_scope(c.buyer_contact_id))
 else true end;
$function$;

create or replace function public.record_trade_payment(
  target_contract uuid,target_schedule uuid,payment_amount numeric,payment_currency text,
  payment_reference text,paid_on timestamptz,request_key text,
  payer_contact uuid default null,payer_organization uuid default null
) returns public.payments
language plpgsql security definer set search_path=public,app_auth,extensions as $$
declare
  ws uuid:=public.current_workspace_id();
  p public.payments;
  receipt jsonb;
  payload jsonb:=jsonb_build_array(target_contract,target_schedule,payment_amount,payment_currency,
    trim(payment_reference),paid_on,payer_contact,payer_organization);
begin
  if current_setting('app.aal',true) is distinct from 'aal2' then raise exception 'MFA_REQUIRED'; end if;
  if not public.is_workspace_member(ws) or public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','FINANCE_MANAGER')
    or not exists (select 1 from public.contracts c where c.workspace_id=ws and c.id=target_contract
      and c.archived_at is null and (c.buyer_contact_id is null or public.historical_contact_scope(c.buyer_contact_id)))
    then raise exception 'payment_not_authorized'; end if;
  if payment_amount is null or payment_amount<>round(payment_amount,2) then raise exception 'payment_invalid'; end if;
  if num_nonnulls(payer_contact,payer_organization)>1
    or (payer_contact is not null and not public.lock_live_contact(ws,payer_contact,true))
    or (payer_organization is not null and not exists (select 1 from public.organizations o where o.workspace_id=ws
      and o.id=payer_organization and o.archived_at is null and public.customer_subject_access('ORGANIZATION',o.id,false)))
    then raise exception 'payment_payer_not_accessible'; end if;

  perform public.cash_finance_lock();
  receipt:=public.commission_receipt(request_key,'TRADE_PAYMENT_RECORD',payload);
  if receipt is not null then
    select * into strict p from public.payments where workspace_id=ws and id=(receipt->>'id')::uuid;
    return p;
  end if;
  p:=public.record_payment(target_contract,target_schedule,payment_amount,payment_currency,payment_reference,paid_on);
  if payer_contact is not null or payer_organization is not null then
    insert into public.trade_payment_payers(workspace_id,payment_id,payer_contact_id,payer_organization_id)
      values(ws,p.id,payer_contact,payer_organization);
  end if;
  perform public.commission_finish(request_key,'TRADE_PAYMENT_RECORD',payload,jsonb_build_object('id',p.id));
  return p;
end;
$$;

create or replace function public.list_students_page(search_query text, page_number integer, page_size integer, status_filter text)
 RETURNS TABLE(id uuid, person_id uuid, student_number text, current_grade text, academic_year text, status text, updated_at timestamp with time zone, name_zh text, name_en text, household_name_zh text, household_name_en text, total_count bigint)
 LANGUAGE sql
 STABLE SECURITY INVOKER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
  select
    s.id,s.person_id,s.student_number,s.current_grade,s.academic_year,s.status,s.updated_at,
    c.name_zh,c.name_en,h.name_zh,h.name_en,count(*) over()
  from public.students s
  join public.contacts c on c.id=s.person_id and c.workspace_id=s.workspace_id
  left join public.households h on h.id=s.household_id and h.workspace_id=s.workspace_id
  where s.workspace_id=public.current_workspace_id()
    and (coalesce(status_filter,'all')='all' or s.status=upper(status_filter))
    and (
      nullif(trim(coalesce(search_query,'')),'') is null
      or c.name_zh ilike '%'||trim(search_query)||'%'
      or c.name_en ilike '%'||trim(search_query)||'%'
      or coalesce(s.student_number,'') ilike '%'||trim(search_query)||'%'
    )
  order by s.updated_at desc,s.id
  limit least(greatest(coalesce(page_size,20),1),50)
  offset (greatest(coalesce(page_number,1),1)-1)*least(greatest(coalesce(page_size,20),1),50);
$function$;

create or replace function public.preview_student_progression_internal( target_workspace uuid,
  from_year text,to_year text,p_idempotency_key text
) returns public.progression_batches
language plpgsql security definer set search_path=public,app_auth,extensions
as $$
declare result public.progression_batches; ws uuid:=target_workspace;
begin
  if nullif(trim(from_year),'') is null or nullif(trim(to_year),'') is null
    or nullif(trim(p_idempotency_key),'') is null or trim(from_year)=trim(to_year) then
    raise exception 'progression_invalid';
  end if;
  insert into public.progression_batches(
    workspace_id,from_academic_year,to_academic_year,status,idempotency_key,previewed_at
  ) values(
    ws,trim(from_year),trim(to_year),'PREVIEWED',trim(p_idempotency_key),now()
  )
  on conflict(workspace_id,idempotency_key) do update
    set previewed_at=public.progression_batches.previewed_at
  returning * into result;

  if (result.from_academic_year,result.to_academic_year) is distinct from (trim(from_year),trim(to_year))
    then raise exception 'progression_request_conflict';end if;
  if result.status<>'PREVIEWED' then return result;end if;
  insert into public.progression_batch_items(
    workspace_id,batch_id,student_id,from_grade,to_grade,action,selected,
    status,error_code,reason,student_updated_at
  )
  select
    ws,result.id,student.id,student.current_grade,
    coalesce(rule.to_grade,student.current_grade),
    coalesce(rule.action,'HOLD'),
    rule.id is not null,
    'PENDING',
    case when rule.id is null then 'GRADE_MAPPING_REQUIRED' end,
    case when rule.id is null then 'No active grade progression rule' else '' end,
    student.updated_at
  from public.students student
  join public.contacts person on person.id=student.person_id and person.workspace_id=student.workspace_id
  left join public.grade_progression_rules rule
    on rule.workspace_id=student.workspace_id and rule.active
    and lower(trim(rule.from_grade))=lower(trim(student.current_grade))
  where student.workspace_id=ws and student.status='ACTIVE'
    and public.student_identity_is_live(student) and public.contact_identity_is_live(person)
    and (p_idempotency_key like 'annual:%' or public.contact_owner_access(ws,person.id,person.owner_id,false))
    and student.academic_year=trim(from_year)
  on conflict(batch_id,student_id) do nothing;
  return result;
end;
$$;

create or replace function public.apply_student_progression_internal(target_workspace uuid,target_batch uuid,p_idempotency_key text)
returns public.progression_batches language plpgsql security definer set search_path=public,app_auth,extensions
as $$
declare
  result public.progression_batches;
  item public.progression_batch_items;
  academic public.student_academic_records;
  has_academic boolean;
  failed_count integer:=0;
begin
  if nullif(trim(p_idempotency_key),'') is null then raise exception 'progression_idempotency_required'; end if;
  select * into result from public.progression_batches
    where id=target_batch and workspace_id=target_workspace for update;
  if not found then raise exception 'progression_not_found'; end if;
  if result.status in ('APPLIED','PARTIAL_FAILED') then return result; end if;
  if result.status<>'PREVIEWED' then raise exception 'progression_not_ready'; end if;
  if result.apply_idempotency_key is not null and result.apply_idempotency_key<>trim(p_idempotency_key) then
    raise exception 'progression_apply_in_progress';
  end if;
  update public.progression_batches set apply_idempotency_key=trim(p_idempotency_key)
  where id=result.id;

  for item in
    select * from public.progression_batch_items
    where batch_id=result.id and status='PENDING' order by id for update
  loop
    perform 1 from public.students where id=item.student_id and workspace_id=result.workspace_id for update;
    if not public.lock_live_student(result.workspace_id,item.student_id,result.execution_source='MANUAL') then
      update public.progression_batch_items
      set status=case when item.selected then 'FAILED' else 'SKIPPED' end,error_code='STUDENT_UNAVAILABLE'
      where id=item.id;
      continue;
    end if;
    if not item.selected then continue;end if;
    if item.action='HOLD' then
      update public.progression_batch_items set status='SKIPPED',error_code='MANUAL_HOLD'
      where id=item.id;
      continue;
    end if;
    if not exists(
      select 1 from public.students
      where id=item.student_id and workspace_id=result.workspace_id
        and academic_year=result.from_academic_year
        and updated_at=item.student_updated_at and status='ACTIVE'
    ) then
      failed_count:=failed_count+1;
      update public.progression_batch_items
      set status='FAILED',error_code='STUDENT_VERSION_CONFLICT'
      where id=item.id;
      continue;
    end if;

    select * into academic from public.student_academic_records
    where workspace_id=result.workspace_id and student_id=item.student_id and archived_at is null
    order by (status='CURRENT') desc,valid_from desc,created_at desc limit 1;
    has_academic:=found;
    update public.student_academic_records
    set status='COMPLETED',valid_to=greatest(valid_from,current_date)
    where workspace_id=result.workspace_id and student_id=item.student_id and status='CURRENT' and archived_at is null;

    insert into public.student_academic_records(
      workspace_id,student_id,school_id,curriculum,grade,academic_year,
      valid_from,valid_to,status,created_by,progression_batch_id
    ) values(
      result.workspace_id,item.student_id,
      case when has_academic then academic.school_id else null end,
      case when has_academic then academic.curriculum else 'UNSPECIFIED' end,
      case when item.action='GRADUATE' then item.from_grade else item.to_grade end,
      result.to_academic_year,current_date,
      case when item.action='GRADUATE' then current_date else null end,
      case when item.action='GRADUATE' then 'COMPLETED' else 'CURRENT' end,
      app_auth.current_user_id(),result.id
    );
    update public.students set
      current_grade=case when item.action='GRADUATE' then current_grade else item.to_grade end,
      academic_year=result.to_academic_year,
      status=case when item.action='GRADUATE' then 'ALUMNI' else status end,
      updated_at=now()
    where id=item.student_id and workspace_id=result.workspace_id;
    update public.progression_batch_items set status='APPLIED',error_code=null
    where id=item.id;
  end loop;

  update public.progression_batch_items set status=case when error_code='GRADE_MAPPING_REQUIRED' then 'FAILED' else 'SKIPPED' end
  where batch_id=result.id and status='PENDING';
  select count(*) into failed_count from public.progression_batch_items where batch_id=result.id and status='FAILED';
  update public.progression_batches set
    status=case when failed_count>0 then 'PARTIAL_FAILED' else 'APPLIED' end,
    applied_at=now()
  where id=result.id returning * into result;
  return result;
end;
$$;

create or replace function public.process_annual_student_progression()
returns integer language plpgsql security definer set search_path=public,app_auth,extensions as $$
declare w record;y integer;b public.progression_batches;processed integer:=0;old_tz text:=current_setting('TimeZone');
begin
 if not pg_try_advisory_xact_lock(hashtextextended('annual-student-progression',0)) then return 0;end if;
 for w in select id,business_timezone from public.workspaces order by id loop
  y:=public.academic_progression_year(current_timestamp,w.business_timezone);
  if exists(select 1 from public.progression_batches where workspace_id=w.id and idempotency_key='annual:'||y) then continue;end if;
  if not exists(select 1 from public.students s join public.contacts c on c.id=s.person_id and c.workspace_id=s.workspace_id
   where s.workspace_id=w.id and s.status='ACTIVE' and s.academic_year=(y-1)::text||'-'||y::text
    and public.student_identity_is_live(s) and public.contact_identity_is_live(c)) then continue;end if;
  perform set_config('TimeZone',w.business_timezone,true);
  b:=public.preview_student_progression_internal(w.id,(y-1)::text||'-'||y::text,y::text||'-'||(y+1)::text,'annual:'||y);
  update public.progression_batches set execution_source='ANNUAL' where id=b.id;
  b:=public.apply_student_progression_internal(w.id,b.id,'annual-apply:'||y);
  processed:=processed+1;
  exit when processed>=10;
 end loop;
 perform set_config('TimeZone',old_tz,true);
 return processed;
end;$$;

create or replace function public.update_progression_batch_item(
 target_item uuid,item_selected boolean,destination_grade text,item_action text,item_reason text
) returns public.progression_batch_items
language plpgsql security definer set search_path=public,app_auth,extensions as $$
declare item public.progression_batch_items; batch public.progression_batches;
 normalized_action text:=upper(trim(coalesce(item_action,''))); ws uuid:=public.current_workspace_id();
begin
 if coalesce(public.current_crm_role(),'') not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER') then raise exception 'progression_forbidden';end if;
 if normalized_action not in ('ADVANCE','GRADUATE','HOLD') or nullif(trim(destination_grade),'') is null then raise exception 'progression_item_invalid';end if;
 select b.* into batch from public.progression_batches b
 join public.progression_batch_items i on i.batch_id=b.id and i.workspace_id=b.workspace_id
 where i.id=target_item and b.workspace_id=ws for update of b;
 if not found then raise exception 'progression_item_not_found';end if;
 if batch.status<>'PREVIEWED' then raise exception 'progression_not_editable';end if;
 select * into strict item from public.progression_batch_items where id=target_item and workspace_id=ws for update;
 if not public.lock_live_student(ws,item.student_id,true) then raise exception 'STUDENT_NOT_FOUND';end if;
 if not exists(select 1 from public.students s where s.id=item.student_id and s.workspace_id=ws
  and s.status='ACTIVE' and s.academic_year=batch.from_academic_year and s.updated_at=item.student_updated_at)
  then raise exception 'STUDENT_VERSION_CONFLICT';end if;
 update public.progression_batch_items set selected=normalized_action<>'HOLD' and item_selected,
  to_grade=trim(destination_grade),action=normalized_action,reason=trim(coalesce(item_reason,'')),
  error_code=case when normalized_action='HOLD' then 'MANUAL_HOLD' else null end
 where id=item.id returning * into item;
 return item;
end $$;

-- Progression history owns grades/actions, not a second person record. Resolve a
-- name only for viewers with independent Contact scope, even after recycling.
create function public.read_progression_batch_items(target_batch uuid)
returns table(id uuid,student_id uuid,from_grade text,to_grade text,action text,selected boolean,status text,
 error_code text,reason text,name_zh text,name_en text,availability text,eligible boolean)
language sql stable security definer set search_path=public,app_auth as $$
 select i.id,case when state.availability='LIVE' then i.student_id end,
  i.from_grade,i.to_grade,i.action,i.selected,i.status,i.error_code,
  case when state.availability in ('LIVE','DELETED','REVOKED') then i.reason else '' end,
  case when state.availability in ('LIVE','DELETED','REVOKED') then coalesce(nullif(trim(c.name_zh),''),nullif(trim(c.name_en),''),s.student_number,'') else '' end,
  case when state.availability in ('LIVE','DELETED','REVOKED') then coalesce(nullif(trim(c.name_en),''),nullif(trim(c.name_zh),''),s.student_number,'') else '' end,
  state.availability,coalesce(state.availability='LIVE' and b.status='PREVIEWED' and i.status='PENDING' and s.status='ACTIVE'
   and s.academic_year=b.from_academic_year and s.updated_at=i.student_updated_at,false)
 from public.progression_batches b
 join public.progression_batch_items i on i.workspace_id=b.workspace_id and i.batch_id=b.id
 left join public.students s on s.workspace_id=i.workspace_id and s.id=i.student_id
 left join public.contacts c on c.workspace_id=s.workspace_id and c.id=s.person_id
 cross join lateral (select case
  when c.id is null or coalesce(c.do_not_contact_reason,'') like 'PRIVACY_DELETION:%' then 'UNAVAILABLE'
  when not public.contact_owner_access(c.workspace_id,c.id,c.owner_id,false) then 'RESTRICTED'
  when s.identity_revoked_at is not null then 'REVOKED'
  when s.archived_at is not null or c.archived_at is not null then 'DELETED'
  when public.student_identity_is_live(s) and public.contact_identity_is_live(c) then 'LIVE'
  else 'UNAVAILABLE' end availability) state
 where b.id=target_batch and b.workspace_id=public.current_workspace_id()
  and public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER')
 order by i.status,i.from_grade,i.id;
$$;
revoke all on function public.read_progression_batch_items(uuid) from public,crm_system,crm_worker;
grant execute on function public.read_progression_batch_items(uuid) to crm_app;

create function public.progression_batch_page(page_number integer,page_size integer) returns jsonb
language sql stable security invoker set search_path=public,app_auth as $$
 with visible as (
  select b.id,b.from_academic_year,b.to_academic_year,b.status,b.created_at
  from public.progression_batches b where b.workspace_id=public.current_workspace_id()
 ), paged as (
  select * from visible order by created_at desc,id
   limit least(greatest(page_size,1),50) offset (greatest(page_number,1)::bigint-1)*least(greatest(page_size,1),50)
 ), counted as (
  select p.*,c.* from paged p cross join lateral (
   select count(*) filter(where i.selected and (p.status<>'PREVIEWED' or i.eligible)) selected,
    count(*) filter(where i.status='APPLIED') applied,
    count(*) filter(where i.availability<>'LIVE' or (p.status='PREVIEWED' and not i.eligible)) invalid,
    count(*) filter(where i.status='FAILED') failed
   from public.read_progression_batch_items(p.id) i
  ) c
 )
 select jsonb_build_object('total',(select count(*) from visible),
  'items',coalesce((select jsonb_agg(to_jsonb(counted) order by created_at desc,id) from counted),'[]'::jsonb));
$$;
revoke all on function public.progression_batch_page(integer,integer) from public,crm_system,crm_worker;
grant execute on function public.progression_batch_page(integer,integer) to crm_app;

-- Preserve personal recovery authorization after active reads exclude archives.
create or replace function public.personal_recycle_access(kind text,r jsonb) returns boolean
language sql stable security definer set search_path=public,app_auth as $$
 select coalesce(public.is_workspace_member(public.current_workspace_id())
 and r->>'workspace_id'=public.current_workspace_id()::text
 and coalesce(r->>'owner_id',r->>'assigned_to',r->>'created_by')=app_auth.current_user_id()::text
 and case kind
  when 'CONTACT' then public.contact_owner_access(public.current_workspace_id(),(r->>'id')::uuid,(r->>'owner_id')::uuid,true)
  when 'STUDENT' then public.historical_contact_scope((r->>'person_id')::uuid)
   and public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST','SALES_SUPPORT','OPERATIONS_MANAGER','OPERATIONS_SPECIALIST','ACADEMIC_SPECIALIST')
  else public.business_record_delete_access(kind,r) end,false);
$$;

-- Only called by the filtered recycle reader. Workspace recoverers already
-- passed SUPER_ADMIN + AAL2; personal recovery still requires Contact scope.
create function public.recycle_record_labels(kind text,r jsonb) returns jsonb
language plpgsql stable set search_path=public,app_auth as $$
declare zh text; en text; number text;
begin
 if kind='STUDENT' then
  select c.name_zh,c.name_en into zh,en from public.contacts c
   where c.id=(r->>'person_id')::uuid and c.workspace_id=public.current_workspace_id()
    and public.contact_owner_access(c.workspace_id,c.id,c.owner_id,false)
    and coalesce(c.do_not_contact_reason,'') not like 'PRIVACY_DELETION:%';
 else
  zh:=coalesce(nullif(trim(r->>'name_zh'),''),nullif(trim(r->>'title_zh'),''));
  en:=coalesce(nullif(trim(r->>'name_en'),''),nullif(trim(r->>'title_en'),''));
 end if;
 number:=coalesce(nullif(trim(r->>'student_number'),''),nullif(trim(r->>'contract_number'),''),
  nullif(trim(r->>'quote_number'),''),nullif(trim(r->>'code'),''),nullif(trim(r->>'name'),''),nullif(trim(r->>'title'),''));
 return jsonb_build_object('zh',coalesce(nullif(trim(zh),''),nullif(trim(en),''),number,''),
  'en',coalesce(nullif(trim(en),''),nullif(trim(zh),''),number,''));
end $$;
revoke all on function public.recycle_record_labels(text,jsonb) from public,crm_app,crm_system,crm_worker;

-- The review reports evidence; it cannot infer misclassification from a Contact
-- type or from a lack of enrollments. Reviewers must affirm a specific source.
create function public.student_identity_evidence(ws uuid,student uuid) returns jsonb
language sql stable set search_path=public,app_auth as $$
 select jsonb_build_object(
  'enrollments',(select count(*) from public.student_enrollments where workspace_id=ws and student_id=student),
  'academicRecords',(select count(*) from public.student_academic_records where workspace_id=ws and student_id=student),
  'admissions',(select count(*) from public.admission_journeys where workspace_id=ws and student_id=student),
  'supportCases',(select count(*) from public.student_success_cases c join public.student_enrollments e
   on e.workspace_id=c.workspace_id and e.id=c.enrollment_id where e.workspace_id=ws and e.student_id=student),
  'pathways',(select count(*) from public.student_pathways where workspace_id=ws and student_id=student),
  'guardians',(select count(*) from public.student_guardian_relationships where workspace_id=ws and student_id=student),
  'appliedProgression',(select count(*) from public.progression_batch_items where workspace_id=ws and student_id=student and status='APPLIED'),
  'previewItems',(select count(*) from public.progression_batch_items where workspace_id=ws and student_id=student and status='PENDING'));
$$;
revoke all on function public.student_identity_evidence(uuid,uuid) from public,crm_app,crm_system,crm_worker;

create function public.inspect_student_identity(target_contact uuid,target_student uuid) returns jsonb
language plpgsql stable security definer set search_path=public,app_auth as $$
declare ws uuid:=public.current_workspace_id(); s public.students; c public.contacts; evidence jsonb;
begin
 if coalesce(public.current_crm_role(),'')<>'SUPER_ADMIN' or app_auth.current_user_id() is null then raise exception 'PERMISSION_DENIED';end if;
 if coalesce(app_auth.current_claims()->>'aal','aal1')<>'aal2' then raise exception 'MFA_REQUIRED';end if;
 if num_nonnulls(target_contact,target_student)<>1 then raise exception 'INVALID_INPUT';end if;
 select * into s from public.students where workspace_id=ws
  and (id=target_student or person_id=target_contact);
 if s.id is null and target_student is not null then raise exception 'STUDENT_NOT_FOUND';end if;
 select * into c from public.contacts where workspace_id=ws and id=coalesce(s.person_id,target_contact);
 if not found then raise exception 'CONTACT_NOT_FOUND';end if;
 evidence:=public.student_identity_evidence(ws,s.id);
 return jsonb_build_object('contactId',c.id,'studentId',s.id,'contactType',c.contact_type,
  'contactArchived',c.archived_at is not null,'studentArchived',s.archived_at is not null,'studentStatus',s.status,
  'updatedAt',s.updated_at,'revokedAt',s.identity_revoked_at,'evidence',evidence,
  'classification',case when s.id is null then 'CONTACT_ONLY' when s.identity_revoked_at is not null then 'REVOKED'
   when exists(select 1 from jsonb_each_text(evidence) e where e.key not in ('previewItems','guardians','academicRecords') and e.value::integer>0) then 'BUSINESS_REVIEW_REQUIRED'
   when (evidence->>'academicRecords')::integer>0 then 'STUDENT_EVIDENCE_PRESENT'
   else 'IDENTITY_UNCONFIRMED' end);
end $$;

create function public.review_student_identity(target_student uuid,expected_updated_at timestamptz,disposition text,review_reference text) returns jsonb
language plpgsql security definer set search_path=public,app_auth as $$
declare ws uuid:=public.current_workspace_id(); s public.students; evidence jsonb; stamp timestamptz;
begin
 if coalesce(public.current_crm_role(),'')<>'SUPER_ADMIN' or app_auth.current_user_id() is null then raise exception 'PERMISSION_DENIED';end if;
 if coalesce(app_auth.current_claims()->>'aal','aal1')<>'aal2' then raise exception 'MFA_REQUIRED';end if;
 if disposition is null or disposition not in ('REVOKE','REINSTATE') or expected_updated_at is null
  or length(trim(coalesce(review_reference,''))) not between 8 and 160 then raise exception 'INVALID_INPUT';end if;
 select * into s from public.students where id=target_student and workspace_id=ws for update;
 if not found then raise exception 'STUDENT_NOT_FOUND';end if;
 if (s.identity_revoked_at is not null)=(disposition='REVOKE') then return public.inspect_student_identity(null,target_student);end if;
 if s.updated_at is distinct from expected_updated_at then raise exception 'STUDENT_VERSION_CONFLICT';end if;
 if disposition='REVOKE' then
  evidence:=public.student_identity_evidence(ws,s.id);
  if exists(select 1 from jsonb_each_text(evidence) e where e.key<>'previewItems' and e.value::integer>0)
   then raise exception 'STUDENT_IDENTITY_REVIEW_REQUIRED';end if;
  stamp:=clock_timestamp();
 elsif not public.lock_live_contact(ws,s.person_id,true) then raise exception 'RESTORE_CONTACT_FIRST';end if;
 update public.students set identity_revoked_at=stamp,updated_at=clock_timestamp() where id=s.id and workspace_id=ws;
 insert into public.audit_events(workspace_id,actor_id,entity_type,entity_id,action,before_data,after_data)
 values(ws,app_auth.current_user_id(),'STUDENT',s.id,
  case disposition when 'REVOKE' then 'STUDENT_IDENTITY_REVOKED' else 'STUDENT_IDENTITY_REINSTATED' end,
  jsonb_build_object('revokedAt',s.identity_revoked_at),jsonb_build_object('revokedAt',stamp,'reviewReference',trim(review_reference)));
 return public.inspect_student_identity(null,target_student);
end $$;
revoke all on function public.inspect_student_identity(uuid,uuid),public.review_student_identity(uuid,timestamptz,text,text) from public,crm_system,crm_worker;
grant execute on function public.inspect_student_identity(uuid,uuid),public.review_student_identity(uuid,timestamptz,text,text) to crm_app;

create or replace function public.query_recycle_records(p_scope text,p_query text,p_kind text,p_retention text,p_page integer,p_page_size integer)
returns jsonb language plpgsql stable security definer set search_path=public,app_auth,extensions as $$
declare
 ws uuid:=public.current_workspace_id();actor uuid:=app_auth.current_user_id();
 resource text;table_name text;fragments text[]:='{}';source_sql text;result jsonb;
begin
 if actor is null or not public.is_workspace_member(ws) or p_scope is null or p_scope not in ('personal','workspace') then raise exception 'recycle_access_denied';end if;
 if p_scope='workspace' then
  if public.current_crm_role()<>'SUPER_ADMIN' then raise exception 'recycle_access_denied';end if;
  if coalesce(app_auth.current_claims()->>'aal','aal1')<>'aal2' then raise exception 'mfa_required';end if;
 end if;
 if p_query is null or length(p_query)>100 or p_kind is null or (p_kind<>'all' and not p_kind=any(public.recycle_resource_kinds()))
  or p_retention is null or p_retention not in ('all','eligible','retained')
  or p_page is null or p_page not between 1 and 1000000 or p_page_size is null or p_page_size not between 1 and 50 then raise exception 'recycle_input_invalid';end if;
 foreach resource in array public.recycle_resource_kinds() loop
  if p_kind<>'all' and resource<>p_kind then continue;end if;
  table_name:=public.deletion_resource_table(resource);
  if table_name is null then raise exception 'recycle_catalog_invalid';end if;
  fragments:=array_append(fragments,format($q$
   select %L::text kind,to_jsonb(x) r from public.%I x
   where workspace_id=$1 and archived_at is not null
   and ($2='workspace' or public.personal_recycle_access(%L,to_jsonb(x)))$q$,resource,table_name,resource));
 end loop;
 source_sql:=array_to_string(fragments,' union all ');
 execute 'with visible as ('||source_sql||$q$), labeled as (
  select kind,r,
   labels.value->>'zh' label_zh,labels.value->>'en' label_en,
   (r->>'archived_at')::timestamptz deleted_at,
   case when kind in ('ORGANIZATION','CONTACT','TASK','STUDENT','HOUSEHOLD','PRODUCT','LEAD')
    then (r->>'archived_at')::timestamptz+interval '30 days' else null end purge_eligible_at
  from visible cross join lateral (select public.recycle_record_labels(kind,r) value) labels), filtered as (
  select * from labeled where
   ($3='' or strpos(lower(label_zh||' '||label_en||' '||(r->>'id')),lower($3))>0)
   and ($4='all' or ($4='eligible' and purge_eligible_at<=now())
    or ($4='retained' and (purge_eligible_at is null or purge_eligible_at>now())))
 ), paged as (select * from filtered order by deleted_at desc,kind,r->>'id' limit $5 offset $6)
 select jsonb_build_object('scope',$2,'page',$7,'pageSize',$5,'total',(select count(*) from filtered),
  'items',coalesce(jsonb_agg(jsonb_build_object('id',r->>'id','kind',kind,'labelZh',label_zh,'labelEn',label_en,
    'deletedAt',r->>'archived_at','purgeEligibleAt',purge_eligible_at) order by deleted_at desc,kind,r->>'id'),'[]'::jsonb)) from paged$q$
 into result using ws,p_scope,trim(p_query),p_retention,p_page_size,(p_page::bigint-1)*p_page_size,p_page;
 return result;
end $$;

create or replace function public.business_record_cleanup_label(kind text,r jsonb) returns text
language plpgsql stable security invoker set search_path=public,app_auth as $$
declare label text;subject uuid;begin
 label:=coalesce(nullif(r->>'name_zh',''),nullif(r->>'name_en',''),nullif(r->>'title',''),nullif(r->>'title_zh',''),nullif(r->>'name',''),nullif(r->>'contract_number',''),nullif(r->>'summary',''),nullif(r->>'label',''),nullif(r->>'code',''));
 if label is not null then return label;end if;
 if kind='STUDENT' then select coalesce(nullif(c.name_zh,''),c.name_en) into label from public.contacts c where c.id=(r->>'person_id')::uuid and c.workspace_id=public.current_workspace_id();
 elsif r->>'student_id' is not null then select coalesce(nullif(c.name_zh,''),c.name_en) into label from public.students s join public.contacts c on c.id=s.person_id where s.id=(r->>'student_id')::uuid;
 elsif r->>'case_id' is not null then select coalesce(nullif(c.name_zh,''),c.name_en) into label from public.student_success_cases sc join public.students s on s.id=sc.student_id join public.contacts c on c.id=s.person_id where sc.id=(r->>'case_id')::uuid;
 elsif r->>'product_id' is not null then select coalesce(nullif(p.name_zh,''),p.name_en) into label from public.products p where p.id=(r->>'product_id')::uuid;
 elsif r->>'organization_id' is not null or kind='ORGANIZATION_PROFILE' then subject:=coalesce((r->>'organization_id')::uuid,(r->>'id')::uuid); select coalesce(nullif(o.name_zh,''),o.name_en) into label from public.organizations o where o.id=subject;
 elsif r->>'household_id' is not null then select coalesce(nullif(h.name_zh,''),h.name_en) into label from public.households h where h.id=(r->>'household_id')::uuid;
 elsif kind='CHANNEL_AGREEMENT_VERSION' then select coalesce(nullif(a.name_zh,''),a.name_en)||' · '||coalesce(r->>'version','') into label from public.channel_agreements a where a.id=(r->>'agreement_id')::uuid;
 end if;
 if kind='PRODUCT_PRICE' and label is not null then label:=label||' · '||coalesce(r->>'currency','')||' '||coalesce(r->>'amount','');end if;
 return coalesce(nullif(label,''),nullif(r->>'student_number',''),nullif(r->>'filename',''),'');
end $$;
