-- Sales-to-service continuity. No historical inference, new financial facts or ACL grants.
create function public.enrollment_recipient_allowed(e public.student_enrollments)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=app_auth.current_user_id(); ok boolean;
begin
  perform 1 from public.workspace_memberships m join app_auth.accounts a on a.id=m.user_id
   where m.workspace_id=public.current_workspace_id() and m.user_id=e.owner_id and m.status='ACTIVE'
   and a.disabled_at is null and a.purged_at is null and a.status='ACTIVE' for share of m,a;
  if not found or actor is null then return false; end if;
  perform set_config('app.user_id',e.owner_id::text,true);
  ok:=public.staff_role_table_access('student_enrollments',true)
      and public.student_enrollment_access(to_jsonb(e),true);
  perform set_config('app.user_id',actor::text,true);
  return ok is true;
end $$;
revoke all on function public.enrollment_recipient_allowed(public.student_enrollments) from public;

create function public.guard_enrollment_assignment() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare buyer uuid;
begin
  -- Direct maintenance may have no application context or a previous tenant's
  -- settings. Its referential constraints still apply. The save RPC always binds ws.
  if new.archived_at is not null or app_auth.current_user_id() is null
    or new.workspace_id is distinct from public.current_workspace_id() then return new; end if;
  if tg_op='INSERT' or (new.opportunity_id,new.household_id) is distinct from (old.opportunity_id,old.household_id) then
    if new.opportunity_id is not null then
      select o.household_id into buyer from public.opportunities o
       where o.id=new.opportunity_id and o.workspace_id=new.workspace_id and o.archived_at is null for share;
      if not found or (buyer is not null and buyer is distinct from new.household_id)
       then raise exception 'enrollment_household_mismatch'; end if;
    end if;
  elsif new.owner_id=old.owner_id then return new;
  end if;
  if new.owner_id<>app_auth.current_user_id() and not public.enrollment_recipient_allowed(new)
    then raise exception 'enrollment_receiver_forbidden'; end if;
  return new;
end $$;
revoke all on function public.guard_enrollment_assignment() from public;
create trigger guard_enrollment_assignment before insert or update of owner_id,opportunity_id,household_id
 on public.student_enrollments for each row execute function public.guard_enrollment_assignment();

-- A receipt for the accountable owner's next step. References only, no copied case notes.
create table public.enrollment_handoffs (
  id uuid primary key, workspace_id uuid not null, enrollment_id uuid not null,
  enrollment_revision integer not null, purpose text not null check(purpose in ('ADMISSIONS','SERVICE')),
  sender_id uuid not null, receiver_id uuid not null check(receiver_id<>sender_id),
  sent_at timestamptz not null default clock_timestamp(),
  status text not null default 'PENDING' check(status in ('PENDING','ACCEPTED','WITHDRAWN','STALE')),
  responded_at timestamptz, responded_by uuid, response_key uuid,
  foreign key(workspace_id,enrollment_id) references public.student_enrollments(workspace_id,id) on delete cascade,
  unique(workspace_id,response_key)
);
create index enrollment_handoff_history on public.enrollment_handoffs(workspace_id,enrollment_id,sent_at desc);
create unique index enrollment_handoff_open on public.enrollment_handoffs(workspace_id,enrollment_id,enrollment_revision,purpose)
 where status in ('PENDING','ACCEPTED');
create index enrollment_handoff_inbox on public.enrollment_handoffs(workspace_id,receiver_id,enrollment_id) where status='PENDING';
alter table public.enrollment_handoffs enable row level security;
revoke all on public.enrollment_handoffs from public,crm_app;
grant select on public.enrollment_handoffs to crm_app;
create policy handoff_read on public.enrollment_handoffs for select to crm_app using (
  workspace_id=public.current_workspace_id() and public.staff_role_table_access('student_enrollments',true)
  and exists(select 1 from public.student_enrollments e where e.id=enrollment_id
    and e.workspace_id=enrollment_handoffs.workspace_id and e.archived_at is null
    and public.student_enrollment_access(to_jsonb(e),true)
    and (app_auth.current_user_id() in (sender_id,receiver_id,e.owner_id,e.sales_owner_id)
         or public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','OPERATIONS_MANAGER')))
);
create view public.enrollment_handoff_records with(security_invoker=true) as
 select h.id,h.enrollment_id,h.enrollment_revision,h.purpose,h.sender_id,h.receiver_id,h.sent_at,h.status,h.responded_at,
   s.display_name_en sender_en,s.display_name_zh sender_zh,r.display_name_en receiver_en,r.display_name_zh receiver_zh
 from public.enrollment_handoffs h
 left join public.user_profiles s on s.user_id=h.sender_id
 left join public.user_profiles r on r.user_id=h.receiver_id;
create view public.enrollment_inbox with(security_invoker=true) as
 select e.* from public.student_enrollment_records e
 where exists(select 1 from public.enrollment_handoffs h
 where h.workspace_id=e.workspace_id and h.enrollment_id=e.id and h.receiver_id=app_auth.current_user_id()
 and h.receiver_id=e.owner_id and h.enrollment_revision=e.revision and h.status='PENDING');
grant select on public.enrollment_handoff_records,public.enrollment_inbox to crm_app;

create function public.expire_enrollment_handoff() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  update public.enrollment_handoffs set status='STALE',responded_at=clock_timestamp()
    where workspace_id=new.workspace_id and enrollment_id=new.id and status='PENDING';
  return new;
end $$;
revoke all on function public.expire_enrollment_handoff() from public;
create trigger expire_enrollment_handoff after update on public.student_enrollments for each row
 when (old.revision is distinct from new.revision or old.archived_at is distinct from new.archived_at
   or old.owner_id is distinct from new.owner_id or old.status is distinct from new.status)
 execute function public.expire_enrollment_handoff();

create function public.decide_enrollment_handoff(enrollment uuid, expected_revision integer,
 purpose_key text, operation_key text, handoff uuid, request_key uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id();
 e public.student_enrollments; h public.enrollment_handoffs; manager boolean;
begin
 if actor is null or public.ai_actor_role(ws) is null or public.staff_role_table_access('student_enrollments',true) is not true
   or operation_key is null or operation_key not in ('SEND','ACCEPT','WITHDRAW') or request_key is null
   or handoff is null or purpose_key is null or purpose_key not in ('ADMISSIONS','SERVICE')
   then raise exception 'enrollment_update_forbidden'; end if;
 select * into e from public.student_enrollments where workspace_id=ws and id=enrollment for update;
 if not found or public.student_enrollment_access(to_jsonb(e),true) is not true
   or public.lock_live_student(ws,e.student_id,true) is not true then raise exception 'enrollment_update_forbidden'; end if;
 manager:=public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','OPERATIONS_MANAGER');
 select * into h from public.enrollment_handoffs where workspace_id=ws and enrollment_id=e.id and id=handoff for update;
 if h.id is not null and h.purpose=purpose_key and h.enrollment_revision=expected_revision
   and ((operation_key='SEND' and h.sender_id=actor and request_key=handoff)
     or (h.response_key=request_key and h.responded_by=actor and
       ((operation_key='ACCEPT' and h.status='ACCEPTED') or (operation_key='WITHDRAW' and h.status='WITHDRAWN'))))
   then return jsonb_build_object('id',h.id,'status',h.status,'replayed',true); end if;
 if e.revision is distinct from expected_revision or e.status in ('WITHDRAWN','CANCELLED','COMPLETED')
   then raise exception 'enrollment_version_conflict'; end if;
 if operation_key='SEND' then
   if request_key<>handoff or h.id is not null then raise exception 'enrollment_request_conflict'; end if;
   if actor=e.owner_id or (not manager and e.sales_owner_id is distinct from actor)
     or public.enrollment_recipient_allowed(e) is not true then raise exception 'enrollment_receiver_forbidden'; end if;
   insert into public.enrollment_handoffs(id,workspace_id,enrollment_id,enrollment_revision,purpose,sender_id,receiver_id)
    values(handoff,ws,e.id,e.revision,purpose_key,actor,e.owner_id) returning * into h;
 else
   if h.id is null or h.status<>'PENDING' or h.purpose<>purpose_key or h.receiver_id<>e.owner_id
     or h.enrollment_revision<>e.revision then raise exception 'enrollment_version_conflict'; end if;
   if (operation_key='ACCEPT' and (actor<>h.receiver_id or not public.enrollment_recipient_allowed(e)))
     or (operation_key='WITHDRAW' and actor<>h.sender_id and not manager)
     then raise exception 'enrollment_update_forbidden'; end if;
   update public.enrollment_handoffs set status=case operation_key when 'ACCEPT' then 'ACCEPTED' else 'WITHDRAWN' end,
     responded_at=clock_timestamp(),responded_by=actor,response_key=request_key where id=h.id returning * into h;
 end if;
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
  values(ws,actor,'ENROLLMENT_HANDOFF_'||operation_key,'ENROLLMENT',e.id,
    jsonb_build_object('handoff',h.id,'revision',e.revision,'purpose',purpose_key));
 return jsonb_build_object('id',h.id,'status',h.status);
exception when unique_violation then raise exception 'enrollment_request_conflict';
end $$;
revoke all on function public.decide_enrollment_handoff(uuid,integer,text,text,uuid,uuid) from public;
grant execute on function public.decide_enrollment_handoff(uuid,integer,text,text,uuid,uuid) to crm_app;

-- Preserve the existing buyer, product, live-link and permission predicate. Append
-- distinguishing labels so equally named students and cohorts can be selected.
create or replace view public.contract_enrollment_candidates with(security_invoker=true) as
 select c.id contract_id,e.id enrollment_id,e.student_name_zh,e.student_name_en,
   e.cohort_name_zh,e.cohort_name_en,co.code cohort_code,e.student_number
 from public.contracts c
 join public.product_cohorts co on co.product_id=c.product_id and co.workspace_id=c.workspace_id
 join public.student_enrollment_records e on e.cohort_id=co.id and e.workspace_id=co.workspace_id
 where (c.household_id is null or e.household_id is null or c.household_id=e.household_id)
 and public.contract_enrollment_access(c.id,e.id,true)
 and not exists(select 1 from public.contract_enrollment_links l where l.contract_id=c.id
   and l.enrollment_id=e.id and l.workspace_id=c.workspace_id and l.status='ACTIVE');

-- A staff-confirmed new inquiry reuses the actual recipient. Never put the
-- student's identity, assessment or private feedback in the sales pool.
alter table public.report_feedback add column inquiry_id uuid references public.leads(id) on delete set null;
create index report_feedback_inquiry on public.report_feedback(inquiry_id) where inquiry_id is not null;
create function public.create_report_inquiry(cmd jsonb, session_id uuid, signature text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id();
 receipt jsonb; g public.report_grants; item uuid:=(cmd->>'feedback')::uuid; lead uuid:=gen_random_uuid();
begin
 if cmd->>'op' is distinct from 'consult' or cmd->'confirmed' is distinct from 'true'::jsonb
  or public.report_manager() is not true or public.staff_role_table_access('leads',true) is not true
  then raise exception 'REPORT_DENIED'; end if;
 receipt:=public.commit_student_report(jsonb_set(cmd,'{op}','"resolve"'),session_id,signature);
 if receipt->>'replayed'='true' then return receipt; end if;
 select grant_row.* into g from public.report_grants grant_row
   join public.report_feedback f on grant_row.id=f.grant_id
   join public.contacts buyer on buyer.id=grant_row.recipient_id and buyer.workspace_id=ws
   join public.student_guardian_relationships rel on rel.id=grant_row.relationship_id and rel.workspace_id=ws
   where f.workspace_id=ws and f.id=item and f.kind='NEXT_STAGE' and f.inquiry_id is null
   and grant_row.workspace_id=ws and grant_row.opened_at is not null
   and grant_row.id=(cmd->>'grantId')::uuid and grant_row.report_id=(cmd->>'id')::uuid
   for share of buyer,rel;
 if not found or public.report_eligible(g) is not true then raise exception 'REPORT_RECIPIENT'; end if;
 perform public.save_lead(lead,null,jsonb_build_object('subject_type','CONTACT','buyer_contact_id',g.recipient_id,
   'pool_visibility','PRIVATE','name_zh','','name_en','','source','SERVICE_INQUIRY',
   'qualification_score',0,'qualification_note','','status','NEW','next_action',''),'inquiry-'||item);
 update public.report_feedback set inquiry_id=lead where id=item;
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
  values(ws,actor,'REPORT_INQUIRY','STUDENT_REPORT',g.report_id,jsonb_build_object('feedback',item));
 return receipt;
end $$;
revoke all on function public.create_report_inquiry(jsonb,uuid,text) from public;
grant execute on function public.create_report_inquiry(jsonb,uuid,text) to crm_app;
