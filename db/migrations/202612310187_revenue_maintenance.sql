-- Maintenance changes a configuration, never the legal identity or a posted fact.
-- Store the old and proposed values. A decision is a new event, not a mutable flag.
create table public.revenue_configuration_events (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null, entity_id uuid not null,
 subject_id uuid not null, revision integer not null, operation text not null,
 prior jsonb not null, proposed jsonb not null, actor uuid not null references app_auth.accounts(id),
 reference text not null check(length(btrim(reference)) between 1 and 200),
 submitted_at timestamptz not null default clock_timestamp(),
 origin uuid unique references public.revenue_configuration_events(id),
 transaction_id xid8 not null default pg_current_xact_id(),
 foreign key(workspace_id,entity_id) references public.revenue_reporting_profiles(workspace_id,reporting_entity_id)
);
create index revenue_configuration_recent on public.revenue_configuration_events(workspace_id,entity_id,submitted_at desc,id);
alter table public.revenue_configuration_events enable row level security;
revoke all on public.revenue_configuration_events from public,crm_app,crm_system,crm_worker;
create function public.revenue_configuration_frozen() returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception 'revenue_retention_required'; end $$;
create trigger configuration_frozen before update or delete on public.revenue_configuration_events
 for each row execute function public.revenue_configuration_frozen();

-- The former guard continues to cover every update without an exact, same-transaction change.
create function public.revenue_change_matches(previous jsonb, incoming jsonb, period boolean)
returns boolean language sql stable set search_path=pg_catalog,public as $$
 select exists(select from public.revenue_configuration_events e
  where e.workspace_id=(previous->>'workspace_id')::uuid and e.entity_id=(previous->>'reporting_entity_id')::uuid
   and e.subject_id=(previous->>'id')::uuid and e.revision=(previous->>'revision')::int
   and e.transaction_id=pg_current_xact_id_if_assigned() and e.actor=app_auth.current_user_id()
   and e.prior=previous and (case when period then e.operation='PERIOD_EDIT'
    else e.operation in ('PROFILE_EDIT','CHANGE_APPROVE') end)
   and incoming=previous||(e.proposed-'authority_reference')||jsonb_build_object('revision',e.revision+1))
$$;

create function public.revenue_period_unused(ws uuid,ent uuid,item uuid) returns boolean
language sql stable set search_path=pg_catalog,public as $$
 select not exists(select from public.revenue_recognition_candidates c where c.workspace_id=ws and
  c.reporting_entity_id=ent and c.accounting_period_id=item) and
  not exists(select from public.recognized_revenue_facts f where f.workspace_id=ws and
  f.reporting_entity_id=ent and f.accounting_period_id=item)
$$;

-- A temporary stand-in must not be the sole successor to a continuing appointment.
create function public.revenue_can_handover(ws uuid,ent uuid,removed uuid) returns boolean
language sql stable set search_path=pg_catalog,public as $$
 with pairs as (
  select a.id maker, b.id checker, a.effective_to is null and b.effective_to is null continuing,
   public.revenue_policy_pair(ws,ent,a.user_id,b.user_id,statement_timestamp()) can_sign
  from public.revenue_authority_assignments a join public.revenue_authority_assignments b
  using(workspace_id,reporting_entity_id)
  where a.workspace_id=ws and a.reporting_entity_id=ent
   and a.user_id<>b.user_id and a.authority='POLICY_OWNER' and b.authority='POLICY_APPROVER'
   and a.status='ACTIVE' and b.status='ACTIVE' and a.revoked_at is null and b.revoked_at is null
   and a.effective_from<=statement_timestamp() and b.effective_from<=statement_timestamp()
   and (a.effective_to is null or a.effective_to>statement_timestamp())
   and (b.effective_to is null or b.effective_to>statement_timestamp())
   and public.revenue_signer(ws,ent,a.user_id,a.authority,statement_timestamp())
   and public.revenue_signer(ws,ent,b.user_id,b.authority,statement_timestamp()))
 select exists(select from pairs where removed not in (maker,checker) and continuing
  and (can_sign or not exists(select from pairs where can_sign)))
$$;

create function public.revenue_profile_maintenance(ws uuid,ent uuid,op text,d jsonb,k text)
returns jsonb language plpgsql set search_path=pg_catalog,public,app_auth as $$
declare
 actor uuid:=app_auth.current_user_id(); p public.revenue_reporting_profiles; b public.revenue_accounting_periods;
 proposal public.revenue_configuration_events; origin_id uuid; object_id uuid; prior_row jsonb; patch jsonb;
 ref text:=btrim(d->>'reference'); rev int:=(d->>'revision')::int; event_id uuid; result jsonb;
begin
 select * into p from public.revenue_reporting_profiles where workspace_id=ws and reporting_entity_id=ent for update;
 if not found or p.status='RETIRED' or rev is null or length(coalesce(ref,'')) not between 1 and 200
  then raise exception 'revenue_version_conflict';end if;
 object_id:=p.id; prior_row:=to_jsonb(p); patch:='{}';
 if op='PERIOD_EDIT' then
  select * into b from public.revenue_accounting_periods where workspace_id=ws and reporting_entity_id=ent
    and id=(d->>'id')::uuid and status='OPEN' and revision=rev for update;
  if not found or not public.revenue_period_unused(ws,ent,b.id) then raise exception 'revenue_period_in_use';end if;
  if length(btrim(coalesce(d->>'period_key',''))) not between 1 and 80 or
    not coalesce(isfinite((d->>'start_on')::date) and isfinite((d->>'end_on')::date) and
     (d->>'start_on')::date<=(d->>'end_on')::date,false) then raise exception 'revenue_period_invalid';end if;
  object_id:=b.id; prior_row:=to_jsonb(b);
  patch:=jsonb_build_object('period_key',btrim(d->>'period_key'),'start_on',(d->>'start_on')::date,'end_on',(d->>'end_on')::date);
 elsif rev<>p.revision then raise exception 'revenue_version_conflict';
 elsif op in ('PROFILE_WITHDRAW','PROFILE_RETURN') then
  if p.status<>'IN_REVIEW' or p.approval_reference is null then raise exception 'revenue_version_conflict';end if;
  if op='PROFILE_RETURN' then
   result:=public.decide_revenue_approval(p.approval_reference,rev,'REJECTED',ref,k);
  else
   update public.approval_requests set status='CANCELLED',decision_reason=ref,updated_at=clock_timestamp()
    where id=p.approval_reference and workspace_id=ws and requester_id=actor and status='PENDING'
     and request_type='REVENUE_REPORTING_PROFILE';
   if not found then raise exception 'revenue_review_invalid';end if;
   insert into public.approval_actions(approval_request_id,actor_id,action) values(p.approval_reference,actor,'CANCELLED');
  end if;
 elsif op in ('PROFILE_EDIT','CHANGE_PROPOSE') then
  if d->'sameEntity' is distinct from 'true'::jsonb or (op='PROFILE_EDIT' and (p.status<>'DRAFT' or actor<>p.created_by)) or
     (op='CHANGE_PROPOSE' and (p.status<>'ACTIVE' or exists(
       select from public.revenue_configuration_events a where a.workspace_id=ws and a.entity_id=ent
        and a.operation='CHANGE_PROPOSE' and not exists(select from public.revenue_configuration_events t where t.origin=a.id))))
   then raise exception 'revenue_version_conflict';end if;
  patch:=d->'profile';
  if jsonb_typeof(patch) is distinct from 'object' or exists(select from unnest(array['legal_name','accounting_framework',
   'cutoff_reference','correction_reference','retention_reference','authority_reference']) z where
   jsonb_typeof(patch->z) is distinct from 'string' or length(btrim(patch->>z)) not between 1 and 200)
   or patch-array['legal_name','accounting_framework','business_timezone','allowed_currencies','cutoff_reference',
     'correction_reference','retention_reference','authority_reference']<>'{}'
   then raise exception 'revenue_input_invalid';end if;
  if patch->>'business_timezone' is distinct from p.business_timezone or not exists(
    select from public.workspaces where id=ws and business_timezone=p.business_timezone)
   then raise exception 'revenue_timezone_invalid';end if;
  if jsonb_typeof(patch->'allowed_currencies') is distinct from 'array'
    or jsonb_array_length(patch->'allowed_currencies') not between 1 and 10
    or exists(select from jsonb_array_elements_text(patch->'allowed_currencies') c
       group by c having count(*)>1 or c is null or c!~'^[A-Z]{3}$') then raise exception 'revenue_currency_invalid';end if;
 elsif op in ('CHANGE_CANCEL','CHANGE_APPROVE','CHANGE_REJECT') then
  select * into proposal from public.revenue_configuration_events a where a.workspace_id=ws and a.entity_id=ent
   and a.id=(d->>'id')::uuid and a.operation='CHANGE_PROPOSE' and a.revision=rev and a.prior=prior_row
   and not exists(select from public.revenue_configuration_events t where t.origin=a.id);
  if not found or p.status<>'ACTIVE' then raise exception 'revenue_version_conflict';end if;
  if (op='CHANGE_CANCEL')<>(proposal.actor=actor) then raise exception 'revenue_self_approval_forbidden';end if;
  if op='CHANGE_APPROVE' and (not public.revenue_signer(ws,ent,proposal.actor,'POLICY_OWNER',proposal.submitted_at)
     or not exists(select from public.workspaces where id=ws and business_timezone=p.business_timezone))
     then raise exception 'revenue_stale_approval';end if;
  origin_id:=proposal.id;patch:=proposal.proposed;
 else raise exception 'revenue_input_invalid';end if;

 insert into public.revenue_configuration_events(workspace_id,entity_id,subject_id,revision,operation,prior,proposed,actor,reference,origin)
  values(ws,ent,object_id,rev,op,prior_row,patch,actor,ref,origin_id) returning id into event_id;
 if op in ('PROFILE_EDIT','CHANGE_APPROVE') then
  update public.revenue_reporting_profiles set legal_name=patch->>'legal_name',accounting_framework=patch->>'accounting_framework',
   allowed_currencies=array(select jsonb_array_elements_text(patch->'allowed_currencies')),
   cutoff_reference=patch->>'cutoff_reference',correction_reference=patch->>'correction_reference',
   retention_reference=patch->>'retention_reference',revision=revision+1 where id=object_id;
 elsif op='PERIOD_EDIT' then
  update public.revenue_accounting_periods set period_key=patch->>'period_key',start_on=(patch->>'start_on')::date,
   end_on=(patch->>'end_on')::date,revision=revision+1 where id=object_id;
 end if;
 return jsonb_build_object('id',event_id,'entity',ent,'operation',op);
end $$;

create function public.revenue_setup_progress(ws uuid,ent uuid,actor uuid) returns jsonb
language sql stable set search_path=pg_catalog,public as $$
 with context as (
  select (statement_timestamp() at time zone w.business_timezone)::date today,
   p.business_timezone=w.business_timezone aligned,p.allowed_currencies
  from public.workspaces w join public.revenue_reporting_profiles p on p.workspace_id=w.id where w.id=ws and p.reporting_entity_id=ent
 ), duties as (
  select public.revenue_control_snapshot(ws,ent,actor) snapshot
 )
 select jsonb_build_object('mode',snapshot->'mode','version',snapshot->'version','aligned',aligned,
  'staffed',snapshot->'staffed','verifier',exists(select from public.revenue_authority_assignments a
    where a.workspace_id=ws and a.reporting_entity_id=ent and a.authority='EVIDENCE_VERIFIER'
     and public.revenue_signer(ws,ent,a.user_id,a.authority,statement_timestamp())),
  'today',today,'period',exists(select from public.revenue_accounting_periods b where b.workspace_id=ws
    and b.reporting_entity_id=ent and b.status='OPEN' and today between b.start_on and b.end_on),
  'policy',exists(select from public.revenue_policy_versions v where v.workspace_id=ws and v.reporting_entity_id=ent
    and v.status='APPROVED' and not v.test_only and v.currency=any(allowed_currencies)
    and today>=v.effective_from and (v.effective_to is null or today<=v.effective_to)))
 from context,duties
$$;

create function public.revenue_change_summary(ws uuid,ent uuid,actor uuid) returns jsonb
language sql stable set search_path=pg_catalog,public as $$
 with events as (
  select id,operation,revision,submitted_at,reference,proposed,
   prior-array['workspace_id','reporting_entity_id','created_by','approval_reference','id'] previous,
   e.actor=$3 mine, (select username from app_auth.accounts where id=e.actor and status='ACTIVE') signer,
   operation='CHANGE_PROPOSE' and not exists(select from public.revenue_configuration_events c where c.origin=e.id) pending
   from public.revenue_configuration_events e where e.workspace_id=ws and e.entity_id=ent
  union all
  select a.id,'PROFILE_'||a.status,(a.request_payload->>'revision')::int,coalesce(a.decided_at,a.updated_at),
   a.decision_reason,null,null,a.requester_id=$3,
   (select username from app_auth.accounts where id=coalesce(a.decided_by,a.requester_id) and status='ACTIVE'),false
  from public.approval_requests a where a.workspace_id=ws and a.request_type='REVENUE_REPORTING_PROFILE'
   and a.request_payload->>'entity'=ent::text
 ), recent as (select * from events order by pending desc,submitted_at desc,id limit 30)
 select coalesce(jsonb_agg(r order by pending desc,submitted_at desc,id),'[]') from recent r
$$;

-- Extend only the latest effective command bodies, preserving all caller grants.
do $install$
declare change record; body text;
begin
 for change in select * from (values
 ('guard_revenue_foundation_row()', $old$if tg_table_name='revenue_policy_versions' then$old$,
 $new$if tg_table_name in ('revenue_reporting_profiles','revenue_accounting_periods') and
      public.revenue_change_matches(to_jsonb(old),to_jsonb(new),tg_table_name='revenue_accounting_periods') then
    return new;
  end if;
  if tg_table_name='revenue_policy_versions' then$new$),
 ('revenue_foundation_command(uuid,text,uuid,integer,jsonb,text)', $old$update public.revenue_authority_assignments set status='REVOKED'$old$,
 $new$if assignment.authority in ('POLICY_OWNER','POLICY_APPROVER')
    and not public.revenue_can_handover(ws,entity,assignment.id) then raise exception 'revenue_last_governor';end if;
  update public.revenue_authority_assignments set status='REVOKED'$new$),
 ('guard_revenue_approval()', $old$if old.status<>'PENDING' or new.status not in$old$,
 $new$if old.request_type='REVENUE_REPORTING_PROFILE' and old.status='PENDING' and new.status='CANCELLED' then
   entity:=(old.request_payload->>'entity')::uuid;
   perform public.revenue_require(entity,'POLICY_OWNER');
   update public.revenue_reporting_profiles p set status='DRAFT',revision=p.revision+1,approval_reference=null
    where p.workspace_id=public.revenue_workspace_id() and p.workspace_id=old.workspace_id
     and p.reporting_entity_id=entity and p.id=old.business_object_id::uuid and p.status='IN_REVIEW'
     and p.created_by=app_auth.current_user_id() and old.requester_id=p.created_by and p.approval_reference=old.id
     and p.revision=(old.request_payload->>'revision')::int;
   if not found then raise exception 'revenue_stale_approval';end if;
   return new;
  end if;
  if old.status<>'PENDING' or new.status not in$new$),
 ('revenue_staff_action(uuid,uuid,text,jsonb,text)', $old$if (isfinite((d->>'until')$old$,
 $new$if d->>'duty' in ('POLICY_OWNER','POLICY_APPROVER') and staff_id=app_auth.current_user_id()
   then raise exception 'revenue_self_assignment_forbidden';end if;
  if (d->>'until' is not null or d->>'duty' not in ('POLICY_OWNER','POLICY_APPROVER')) and (isfinite((d->>'until')$new$),
 ('revenue_staff_action(uuid,uuid,text,jsonb,text)', $old$('EVIDENCE_VERIFIER','RECOGNITION_PREPARER','RECOGNITION_REVIEWER','POSTING_AUTHORITY')$old$,
 $new$('EVIDENCE_VERIFIER','RECOGNITION_PREPARER','RECOGNITION_REVIEWER','POSTING_AUTHORITY','POLICY_OWNER','POLICY_APPROVER')$new$),
 ('revenue_control_snapshot(uuid,uuid,uuid)', $old$d.user_id<>actor and (public.revenue_has_authority$old$,
 $new$d.user_id<>actor and (d.authority not in ('POLICY_OWNER','POLICY_APPROVER')
     or public.revenue_can_handover(ws,ent,d.id)) and (public.revenue_has_authority$new$),
 ('revenue_selected_workspace(uuid,uuid,integer,jsonb)', $old$active:=profile->>'status'='ACTIVE';$old$,
 $new$active:=profile->>'status'='ACTIVE';
  if current_setting('app.aal',true)='aal2' then
   profile:=profile||jsonb_build_object('progress',public.revenue_setup_progress(ws,entity,actor));
  end if;$new$),
 ('revenue_admin_configuration_read()', $old$'controls',public.revenue_control_snapshot$old$,
 $new$'changes',public.revenue_change_summary(ws,p.reporting_entity_id,actor),
     'progress',public.revenue_setup_progress(ws,p.reporting_entity_id,actor),
     'can_withdraw',p.status='IN_REVIEW' and p.created_by=actor and public.revenue_has_authority(p.reporting_entity_id,'POLICY_OWNER'),
     'authority_reference',(select e.proposed->>'authority_reference' from public.revenue_configuration_events e
       where e.workspace_id=ws and e.entity_id=p.reporting_entity_id and e.operation in ('PROFILE_EDIT','CHANGE_APPROVE')
       order by e.revision desc limit 1),
     'controls',public.revenue_control_snapshot$new$),
 ('revenue_admin_configuration_read()', $old$'end_on',b.end_on,'status',b.status$old$,
 $new$'end_on',b.end_on,'status',b.status,'revision',b.revision,'closed_at',b.closed_at,'close_reference',b.close_reference,
      'editable',b.status='OPEN' and public.revenue_has_authority(p.reporting_entity_id,'POLICY_OWNER')
         and public.revenue_period_unused(ws,p.reporting_entity_id,b.id)$new$),
 ('revenue_admin_configuration_command(text,uuid,jsonb,text)', $old$-- Check visibility$old$,
 $new$if command in ('PROFILE_EDIT','PROFILE_WITHDRAW','PROFILE_RETURN','CHANGE_PROPOSE','CHANGE_CANCEL',
                       'CHANGE_APPROVE','CHANGE_REJECT','PERIOD_EDIT') then
   perform public.revenue_require(entity,case when command in ('PROFILE_RETURN','CHANGE_APPROVE','CHANGE_REJECT')
      then 'POLICY_APPROVER' else 'POLICY_OWNER' end);
   result:=public.commission_receipt(request_key,'REVENUE_ADMIN_CONFIGURATION',payload);
   if result is not null then return result;end if;
   result:=public.revenue_profile_maintenance(ws,entity,command,data,request_key||':review');
   perform public.revenue_audit('REVENUE_'||command,(result->>'id')::uuid,jsonb_build_object('entity',entity,'revision',data->'revision'));
   return public.commission_finish(request_key,'REVENUE_ADMIN_CONFIGURATION',payload,result);
  end if;
  -- Check visibility$new$),
 ('revenue_admin_configuration_command(text,uuid,jsonb,text)', $old$if command='PROFILE_CREATE' then$old$,
 $new$if command='PROFILE_CREATE' then
   -- Further entities require an existing active owner/checker pair. No directory discovery.
   if exists(select from public.revenue_reporting_profiles where workspace_id=ws)
    and not exists(select from public.revenue_reporting_profiles s where s.workspace_id=ws and s.status='ACTIVE'
     and (data->>'owner')::uuid=actor and public.revenue_policy_pair(ws,s.reporting_entity_id,actor,
       (data->>'approver')::uuid,statement_timestamp())) then raise exception 'revenue_authority_required';end if;$new$)
 ) patches(signature,anchor,replacement) loop
  body:=replace(pg_get_functiondef(('public.'||change.signature)::regprocedure),chr(13),'');
  if strpos(body,change.anchor)=0 then raise exception 'Revenue configuration contract drift in %',change.signature;end if;
  execute replace(body,change.anchor,change.replacement);
 end loop;
end $install$;

revoke all on function public.revenue_configuration_frozen(),public.revenue_change_matches(jsonb,jsonb,boolean),
 public.revenue_period_unused(uuid,uuid,uuid),public.revenue_can_handover(uuid,uuid,uuid),
 public.revenue_profile_maintenance(uuid,uuid,text,jsonb,text),public.revenue_setup_progress(uuid,uuid,uuid),
 public.revenue_change_summary(uuid,uuid,uuid) from public,crm_app,crm_worker,crm_system;
