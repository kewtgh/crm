-- Controlled operations only. Both signatures refer to an independently approved
-- institutional instrument. Runtime identities cannot issue a mandate.
alter table public.economic_mandates alter column enabled set default false;
create table public.economic_authorizations(
 receipt uuid primary key,workspace_id uuid not null,entity_id uuid not null,revision integer not null,
 action text not null check(action in ('ACTIVATE','WITHDRAW')),instrument text not null,approval text not null,
 issuer uuid not null references app_auth.accounts,reviewer uuid not null references app_auth.accounts,
 starts timestamptz not null,expires timestamptz not null,recorded timestamptz not null default clock_timestamp(),
 sources text not null check(sources='EXPLICIT_EARNED_AND_REVERSALS'),
 unique(workspace_id,entity_id,revision),check(issuer<>reviewer),check(starts<expires and isfinite(starts) and isfinite(expires)),
 foreign key(workspace_id,entity_id) references public.economic_mandates(workspace_id,entity_id));
alter table public.economic_authorizations enable row level security;
revoke all on public.economic_authorizations from public,crm_app,crm_system,crm_worker;

create function public.mandate_authority(ws uuid,ent uuid,usr uuid,responsibility text) returns boolean
 language sql stable set search_path=pg_catalog,public as $$
 select exists(select from public.revenue_authority_assignments a join public.workspace_memberships m
 on m.workspace_id=a.workspace_id and m.user_id=a.user_id where a.workspace_id=ws and a.reporting_entity_id=ent
 and a.authority=responsibility and a.user_id=usr and a.status='ACTIVE' and a.revoked_at is null
 and a.effective_from<=now() and (a.effective_to is null or a.effective_to>now()) and m.status='ACTIVE' and m.role in ('SUPER_ADMIN','ADMIN'))
$$;
revoke all on function public.mandate_authority(uuid,uuid,uuid,text) from public,crm_app,crm_system,crm_worker;

create function public.configure_economic_mandate(ws uuid,ent uuid,expected int,operation text,policy_ref text,approval_ref text,
 maker uuid,checker uuid,valid_from timestamptz,valid_until timestamptz,request_id uuid,apply_change boolean default false)
 returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare previous public.economic_authorizations;prior public.economic_authorizations;
begin
 perform pg_advisory_xact_lock(hashtextextended(ws::text||'economics',0));
 if (request_id is not null and expected>=0 and operation in ('ACTIVATE','WITHDRAW') and maker<>checker
  and policy_ref ~ '^[A-Za-z0-9][A-Za-z0-9_.:/-]{2,127}$' and approval_ref ~ '^[A-Za-z0-9][A-Za-z0-9_.:/-]{2,127}$'
  and valid_until>valid_from and isfinite(valid_from) and isfinite(valid_until)
  and public.mandate_authority(ws,ent,maker,'POLICY_OWNER') and public.mandate_authority(ws,ent,checker,'POLICY_APPROVER')
  and exists(select from public.revenue_reporting_profiles where workspace_id=ws and reporting_entity_id=ent and status='ACTIVE' for share))
   is not true then raise exception 'MANDATE_INVALID';end if;
 select * into previous from public.economic_authorizations where workspace_id=ws and entity_id=ent order by revision desc limit 1;
 select * into prior from public.economic_authorizations where receipt=request_id;
 if found then
  if row(prior.workspace_id,prior.entity_id,prior.revision,prior.action,prior.instrument,prior.approval,prior.issuer,prior.reviewer,prior.starts,prior.expires)
   is distinct from row(ws,ent,expected+1,operation,policy_ref,approval_ref,maker,checker,valid_from,valid_until)
   then raise exception 'MANDATE_CONFLICT';end if;
  return jsonb_build_object('receipt',request_id,'revision',prior.revision,'replayed',true);
 end if;
 if expected<>coalesce(previous.revision,0) or
  (operation='ACTIVATE' and (valid_until<=now() or previous.action='ACTIVATE' and previous.expires>now()))
  or (operation='WITHDRAW' and (previous.action is distinct from 'ACTIVATE' or previous.instrument<>policy_ref))
  then raise exception 'MANDATE_CONFLICT';end if;
 if apply_change is not true then return jsonb_build_object('dryRun',true,'next',expected+1);end if;
 insert into public.economic_mandates(workspace_id,entity_id,reference,enabled) values(ws,ent,policy_ref,operation='ACTIVATE')
 on conflict(workspace_id,entity_id) do update set reference=excluded.reference,enabled=excluded.enabled;
 insert into public.economic_authorizations(receipt,workspace_id,entity_id,revision,action,instrument,approval,issuer,reviewer,starts,expires,sources)
 values(request_id,ws,ent,expected+1,operation,policy_ref,approval_ref,maker,checker,valid_from,valid_until,'EXPLICIT_EARNED_AND_REVERSALS');
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
 values(ws,checker,'MANDATE_'||operation,'ECONOMIC_AUTHORIZATION',request_id,jsonb_build_object('revision',expected+1,'operator',session_user));
 return jsonb_build_object('receipt',request_id,'revision',expected+1);
end $$;
revoke all on function public.configure_economic_mandate(uuid,uuid,int,text,text,text,uuid,uuid,timestamptz,timestamptz,uuid,boolean)
 from public,crm_app,crm_worker,crm_system;

create function public.current_mandate(ws uuid,ent uuid) returns uuid language sql stable set search_path=pg_catalog,public as $$
 select a.receipt from (select * from public.economic_authorizations where workspace_id=ws and entity_id=ent
  order by revision desc limit 1) a join public.economic_mandates m using(workspace_id,entity_id)
 where m.enabled and m.reference=a.instrument and a.action='ACTIVATE' and a.starts<=now() and a.expires>now()
 and public.mandate_authority(ws,ent,a.issuer,'POLICY_OWNER') and public.mandate_authority(ws,ent,a.reviewer,'POLICY_APPROVER')
$$;
revoke all on function public.current_mandate(uuid,uuid) from public,crm_app,crm_system,crm_worker;
-- Bind analysis to the active instruments. A new edition cannot revive old reviews.
create function public.economic_policy_stamp(ent uuid) returns text language sql stable security definer set search_path=pg_catalog,public as $$
 select encode(sha256(convert_to(jsonb_agg(jsonb_build_array(p.reporting_entity_id,
   public.current_mandate(p.workspace_id,p.reporting_entity_id)) order by p.reporting_entity_id)::text,'UTF8')),'hex')
 from public.revenue_reporting_profiles p where p.workspace_id=public.revenue_workspace_id() and p.status='ACTIVE'
 and exists(select from public.economic_scope(ent) where can_check)
$$;
revoke all on function public.economic_policy_stamp(uuid) from public,crm_system,crm_worker;
grant execute on function public.economic_policy_stamp(uuid) to crm_app;
do $$
declare original text;patched text;
begin
 original:=pg_get_functiondef('public.economic_scope(uuid)'::regprocedure);
 patched:=replace(original,'m.entity_id=ent and m.enabled','m.entity_id=ent and m.enabled and public.current_mandate(m.workspace_id,ent) is not null');
 if patched=original then raise exception 'ECONOMIC_SCOPE_CHANGED'; end if;
 execute patched;
end $$;

-- The authorized list is not proof of a single active entity. Never return hidden labels or ids.
do $$
declare original text;patched text;
begin
 original:=pg_get_functiondef('public.revenue_workspace_read(uuid,uuid,integer,jsonb)'::regprocedure);
 patched:=replace(original,'if jsonb_array_length(choices)>1 then',
   $new$if jsonb_array_length(choices)>1 or (jsonb_array_length(choices)=1 and exists(
    select from public.revenue_reporting_profiles where workspace_id=ws and status='ACTIVE' offset 1)) then$new$);
 if original=patched then raise exception 'REVENUE_SELECTION_CHANGED';end if;
 execute patched;
end $$;

create function public.cost_default_allowed(ent uuid) returns boolean language sql stable security definer
 set search_path=pg_catalog,public as $$
 select public.cost_access(ent) is true and exists(
   select from public.revenue_reporting_profiles p where p.workspace_id=public.revenue_workspace_id() and p.status='ACTIVE'
   group by p.workspace_id having count(*)=1 and bool_and(p.reporting_entity_id=ent))
$$;
revoke all on function public.cost_default_allowed(uuid) from public,crm_system,crm_worker;
grant execute on function public.cost_default_allowed(uuid) to crm_app;
