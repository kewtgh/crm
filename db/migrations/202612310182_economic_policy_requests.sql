-- A reference to an already authorized institutional instrument, never a commission rule.
create table public.economic_policy_requests(
 id uuid primary key, workspace_id uuid not null, entity_id uuid not null, expected int not null check(expected>=0),
 operation text not null check(operation in ('ACTIVATE','WITHDRAW')), instrument text not null, approval text not null,
 issuer uuid not null references app_auth.accounts, reviewer uuid not null references app_auth.accounts,
 starts timestamptz not null, expires timestamptz not null, submitted timestamptz not null default now(),
 decision text check(decision in ('APPROVE','DECLINE','CANCEL')), decided timestamptz, check(issuer<>reviewer),
 foreign key(workspace_id,issuer) references public.workspace_memberships(workspace_id,user_id),
 foreign key(workspace_id,reviewer) references public.workspace_memberships(workspace_id,user_id)
);
create index mandate_inbox on public.economic_policy_requests(workspace_id,entity_id,submitted desc);
alter table public.economic_policy_requests enable row level security;
revoke all on public.economic_policy_requests from public,crm_app,crm_worker,crm_system;

create function public.economic_policy_request(cmd jsonb,sid uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id(); ent uuid:=(cmd->>'entity')::uuid;
 op text:=cmd->>'op'; maker boolean;checker boolean; req uuid:=(cmd->>'requestKey')::uuid;
 a public.economic_authorizations; p public.economic_policy_requests; prior public.mutation_receipts;
 digest text:=encode(sha256(convert_to(cmd::text,'UTF8')),'hex'); result jsonb;
begin
 if public.ai_active_session(ws,sid) is not true or public.cost_access(ent) is not true
  or op is null or pg_column_size(cmd)>4096 then raise exception 'POLICY_DENIED';end if;
 if op<>'READ' then perform pg_advisory_xact_lock(hashtextextended(ws::text||'economics',0));end if;
 perform 1 from public.revenue_authority_assignments where workspace_id=ws and reporting_entity_id=ent
  and authority in ('POLICY_OWNER','POLICY_APPROVER') for share;
 maker:=public.current_crm_role()='SUPER_ADMIN' and public.mandate_authority(ws,ent,actor,'POLICY_OWNER');
 checker:=public.mandate_authority(ws,ent,actor,'POLICY_APPROVER');
 if (maker or checker) is not true then raise exception 'POLICY_DENIED';end if;
 select * into a from public.economic_authorizations where workspace_id=ws and entity_id=ent order by revision desc limit 1;
 if op='READ' then
  return jsonb_build_object('maker',maker,'checker',checker,'requiresWithdrawal',coalesce(a.action='ACTIVATE' and a.expires>now(),false),'revision',coalesce(a.revision,0),'action',a.action,
   'instrument',a.instrument,'starts',a.starts,'expires',a.expires,'active',public.current_mandate(ws,ent) is not null,
   'staff',(select jsonb_agg(d) from (
    select r.user_id id,coalesce(nullif(u.display_name_zh,''),u.display_name_en,u.username) name,r.authority
     from public.revenue_authority_assignments r join public.user_profiles u on u.user_id=r.user_id
     join public.workspace_memberships m on m.workspace_id=r.workspace_id and m.user_id=r.user_id and m.status='ACTIVE'
    where r.workspace_id=ws and r.reporting_entity_id=ent and r.revoked_at is null and r.status='ACTIVE'
    and r.effective_from<=now() and (r.effective_to is null or r.effective_to>now())
    order by r.authority,r.user_id limit 100) d),
   'history',(select jsonb_agg(h) from (select revision,action,instrument,approval,starts,expires,receipt from public.economic_authorizations
    where workspace_id=ws and entity_id=ent order by revision desc limit 10) h),
   'requests',(select jsonb_agg(x) from (select id,operation,instrument,approval,expected,starts,expires,issuer=actor mine,reviewer=actor assigned
    from public.economic_policy_requests where workspace_id=ws and entity_id=ent and decision is null and expected=coalesce(a.revision,0)
    and actor in (issuer,reviewer) order by submitted desc limit 20) x));
 end if;
 if req is null or (case when op in ('PREVIEW','SUBMIT','CANCEL') then maker when op in ('DECLINE','APPROVE') then checker end) is not true then raise exception 'POLICY_DENIED';end if;
 select * into prior from public.mutation_receipts where workspace_id=ws and request_key='mandate-'||req;
 if found then
  if prior.created_by is distinct from actor or prior.operation<>'MANDATE' or prior.result->>'hash' is distinct from digest then raise exception 'MANDATE_CONFLICT';end if;
  return (prior.result-'hash')||jsonb_build_object('replayed',true);
 end if;
 if op in ('PREVIEW','SUBMIT') then
  p.id:=req;p.expected:=(cmd->>'revision')::int;p.operation:=cmd->>'operation';p.instrument:=cmd->>'instrument';
  p.approval:=cmd->>'approval';p.issuer:=actor;p.reviewer:=(cmd->>'reviewer')::uuid;
  p.starts:=(cmd->>'starts')::timestamptz;p.expires:=(cmd->>'expires')::timestamptz;
  result:=public.configure_economic_mandate(ws,ent,p.expected,p.operation,p.instrument,p.approval,actor,p.reviewer,p.starts,p.expires,req,false);
  if op='PREVIEW' then return result;end if;
  if exists(select from public.economic_policy_requests r where r.workspace_id=ws and r.entity_id=ent and r.expected=p.expected and r.decision is null
   and r.issuer=actor) then raise exception 'MANDATE_CONFLICT';end if;
  insert into public.economic_policy_requests(id,workspace_id,entity_id,expected,operation,instrument,approval,issuer,reviewer,starts,expires)
   values(req,ws,ent,p.expected,p.operation,p.instrument,p.approval,actor,p.reviewer,p.starts,p.expires);
 else
  select * into p from public.economic_policy_requests where workspace_id=ws and entity_id=ent and id=(cmd->>'id')::uuid for update;
  if not found or p.decision is not null or p.expected is distinct from (cmd->>'revision')::int or
   (case when op='CANCEL' then p.issuer=actor else p.reviewer=actor and p.issuer<>actor end) is not true then raise exception 'POLICY_DENIED';end if;
  if op='APPROVE' then
   perform 1 from public.workspace_memberships where workspace_id=ws and user_id=p.issuer and status='ACTIVE' and role='SUPER_ADMIN' for share;
   if not found then raise exception 'POLICY_DENIED';end if;
   perform public.configure_economic_mandate(ws,ent,p.expected,p.operation,p.instrument,p.approval,p.issuer,actor,p.starts,p.expires,p.id,true);
  end if;
  update public.economic_policy_requests set decision=op,decided=clock_timestamp() where id=p.id;
 end if;
 result:=jsonb_build_object('id',p.id,'receipt',req,'action',op);
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by) values(ws,'mandate-'||req,'MANDATE',result||jsonb_build_object('hash',digest),actor);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
  values(ws,actor,'ECONOMIC_POLICY_'||op,'ECONOMIC_POLICY_REQUEST',p.id,jsonb_build_object('previous',p.expected,'entity',ent));
 return result;
end $$;
revoke all on function public.economic_policy_request(jsonb,uuid) from public,crm_worker,crm_system;
grant execute on function public.economic_policy_request(jsonb,uuid) to crm_app;
