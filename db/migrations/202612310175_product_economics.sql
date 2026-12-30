-- No existing workspace is enrolled. Only an explicitly authorized governance
-- record may enable management commission designation.
create table public.economic_mandates(
 workspace_id uuid not null,entity_id uuid not null,reference text not null check(trim(reference)<>''),
 enabled boolean not null default true,
 id uuid primary key default gen_random_uuid(),unique(workspace_id,entity_id),
 foreign key(workspace_id,entity_id) references public.revenue_reporting_profiles(workspace_id,reporting_entity_id)
);
alter table public.economic_mandates enable row level security;
revoke all on public.economic_mandates from public,crm_app,crm_worker,crm_system;

-- Each entity still goes through its own profile approval and authority checks.
-- A workspace with more than one visible entity has no implicit landing entity.
drop index public.revenue_one_active_profile;
create index revenue_active_profiles on public.revenue_reporting_profiles(workspace_id,reporting_entity_id) where status='ACTIVE';
alter function public.revenue_workspace_read(uuid,uuid,integer,jsonb) rename to revenue_selected_workspace;
revoke all on function public.revenue_selected_workspace(uuid,uuid,integer,jsonb) from public,crm_app,crm_system,crm_worker;
create function public.revenue_workspace_read(entity uuid default null,contract_filter uuid default null,page_number integer default 1,filters jsonb default '{}')
 returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare choices jsonb;ws uuid:=public.revenue_workspace_id();
begin
 if ws is null or public.current_crm_role() not in ('ADMIN','SUPER_ADMIN') then raise exception 'revenue_authority_required';end if;
 if entity is null then
  select jsonb_agg(jsonb_build_object('id',p.reporting_entity_id,'name',p.legal_name,'status',p.status) order by p.legal_name,p.id)
   into choices from public.revenue_reporting_profiles p where p.workspace_id=ws
    and exists(select from public.revenue_authority_assignments x where x.workspace_id=ws and x.reporting_entity_id=p.reporting_entity_id
     and x.user_id=app_auth.current_user_id() and public.revenue_has_authority(p.reporting_entity_id,x.authority));
  if jsonb_array_length(choices)>1 then return jsonb_build_object('state','SELECT_ENTITY','entities',choices);end if;
  entity:=(choices->0->>'id')::uuid;
 end if;
 return public.revenue_selected_workspace(entity,contract_filter,page_number,filters);
end$$;
revoke all on function public.revenue_workspace_read(uuid,uuid,integer,jsonb) from public,crm_app,crm_system,crm_worker;
grant execute on function public.revenue_workspace_read(uuid,uuid,integer,jsonb) to crm_app;

-- No amounts in the decision history. An approval identifies a whole earned
-- entry, never a settlement, a portion of an entry or a reversal.
create table public.economic_designations(
 workspace_id uuid not null,accrual_id uuid not null,revision int not null check(revision>0),
 entity_id uuid not null,decision text not null check(decision in ('PROPOSE','APPROVE','REJECT')),
 actor uuid not null references app_auth.accounts,recorded timestamptz not null default clock_timestamp(),
 basis text not null check(length(trim(basis)) between 1 and 500),
 primary key(workspace_id,accrual_id,revision),
 foreign key(workspace_id,accrual_id) references public.commission_accruals(workspace_id,id),
 foreign key(workspace_id,entity_id) references public.revenue_reporting_profiles(workspace_id,reporting_entity_id)
);
create table public.economic_reviews(
 workspace_id uuid not null,entity_id uuid not null,product_id uuid not null,cohort_id uuid,
 starts date not null,ends date not null,currency text not null check(currency~'^[A-Z]{3}$'),
 cost_review uuid not null,actor uuid not null references app_auth.accounts,
 recorded timestamptz not null default clock_timestamp(),id uuid primary key default gen_random_uuid(),
 rule text not null default 'MANAGEMENT_1',stamp text not null check(stamp~'^[a-f0-9]{64}$'),
 coverage text not null check(coverage in ('ALL_EARNED','NONE_APPLICABLE')),
 basis text not null check(length(trim(basis)) between 1 and 500),
 exclusions text not null check(length(trim(exclusions)) between 1 and 500),
 check(ends>=starts and ends-starts<=365),
 foreign key(workspace_id,entity_id,cost_review) references public.cost_records(workspace_id,entity_id,id),
 foreign key(workspace_id,product_id) references public.products(workspace_id,id),
 foreign key(workspace_id,cohort_id) references public.product_cohorts(workspace_id,id),
 unique nulls not distinct(workspace_id,entity_id,product_id,cohort_id,starts,ends,currency,actor,stamp)
);
create index economic_reviews_scope on public.economic_reviews(entity_id,actor,product_id,starts,ends,recorded desc);
create index economic_earned_period on public.commission_accruals(workspace_id,currency,accrued_at);
create index economic_fact_period on public.recognized_revenue_facts(workspace_id,reporting_entity_id,currency,business_date);

-- Unassigned channel evidence has no report boundary. Do not expose the
-- cross-entity mapping or differences to a partial observer.
create function public.economic_scope(ent uuid) returns table(name text,currencies text[],tz text,
 can_cost boolean,can_revenue boolean,can_channel boolean,can_propose boolean,can_check boolean,mandated boolean)
 language sql stable security definer set search_path=pg_catalog,public as $$
 with rights as (
 select p.legal_name,p.allowed_currencies,p.business_timezone,
 public.cost_access(ent) costs,
 (public.revenue_has_authority(ent,'RECOGNITION_PREPARER') or public.revenue_has_authority(ent,'RECOGNITION_REVIEWER')
  or public.revenue_has_authority(ent,'POSTING_AUTHORITY')) rev,
 public.revenue_has_authority(ent,'POLICY_OWNER') maker,public.revenue_has_authority(ent,'POLICY_APPROVER') checker,
 not exists(select from public.revenue_reporting_profiles other where other.workspace_id=p.workspace_id
   and other.status='ACTIVE' and public.cost_access(other.reporting_entity_id) is not true) complete_scope,
 exists(select from public.economic_mandates m where m.workspace_id=p.workspace_id and m.entity_id=ent and m.enabled) policy
 from public.revenue_reporting_profiles p join public.workspaces w on w.id=p.workspace_id and w.business_timezone=p.business_timezone
 where p.workspace_id=public.revenue_workspace_id() and p.reporting_entity_id=ent and p.status='ACTIVE'
 and current_setting('app.aal',true)='aal2' and public.current_crm_role() in ('ADMIN','SUPER_ADMIN')
 )
 select legal_name,allowed_currencies,business_timezone,costs,rev,costs and complete_scope,
 maker and complete_scope and policy,checker and complete_scope and policy,policy
 from rights where costs or rev
$$;
-- The profile table's RLS is narrower than the fact table's. Expose only
-- labels for entities already available through the Revenue workspace.
create function public.economic_entities() returns table(entity uuid,name text,currencies text[],can_cost boolean)
 language sql stable security definer set search_path=pg_catalog,public as $$
 select p.reporting_entity_id,a.name,a.currencies,a.can_cost from public.revenue_reporting_profiles p
 cross join lateral public.economic_scope(p.reporting_entity_id) a
 where p.workspace_id=public.revenue_workspace_id() and p.status='ACTIVE' order by p.legal_name,p.id limit 51
$$;
-- A denial never returns a hidden amount, identity or count. Check channel
-- coverage before treating even an empty result as a candidate for review.
create function public.economic_channel_clear(ent uuid,lo date,hi date,ccy text) returns boolean
 language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare zone text;
begin
 select tz into zone from public.economic_scope(ent) where can_channel and ccy=any(currencies);
 if not found or ccy is null or lo is null or hi is null or hi-lo not between 0 and 731 then return false;end if;
 return not exists(
  select from public.commission_accruals x
  left join public.commission_accruals root on root.id=coalesce(x.reverses_accrual_id,x.id) and root.workspace_id=x.workspace_id
  left join public.student_enrollments e on e.workspace_id=x.workspace_id and e.id=x.enrollment_id
  left join public.organizations o on o.workspace_id=x.workspace_id and o.id=x.organization_id
  left join public.organization_business_profiles b on b.workspace_id=o.workspace_id and b.id=o.id
  where x.workspace_id=public.revenue_workspace_id() and x.currency=ccy
   and x.accrued_at>=lo::timestamp at time zone zone and x.accrued_at<(hi+1)::timestamp at time zone zone
   and (public.channel_commercial_access(x.organization_id,false) is not true or o.archived_at is not null
    or (coalesce(b.organization_type,o.organization_type) in ('SCHOOL','PARTNER') or b.roles && array['SCHOOL_ENTRY','REFERRAL_PARTNER','TOUR_PARTNER']::text[]) is not true
    or (x.enrollment_id is not null and public.student_enrollment_access(to_jsonb(e),false) is not true)
    or public.customer_subject_access('ORGANIZATION',x.organization_id,false) is not true
    or exists(select from public.economic_designations d where d.workspace_id=x.workspace_id and d.accrual_id=root.id
      and public.cost_access(d.entity_id) is not true)
    or exists(select from public.contract_specified_services svc where svc.workspace_id=x.workspace_id and svc.contract_id=root.contract_id
      and svc.reporting_entity_id<>(select d.entity_id from public.economic_designations d where d.workspace_id=x.workspace_id
        and d.accrual_id=root.id and d.decision='APPROVE' order by d.revision desc limit 1))
    or root.entry_type is distinct from 'EARNED' or root.currency<>x.currency or root.organization_id<>x.organization_id
    or root.enrollment_id is distinct from x.enrollment_id or root.rule_id<>x.rule_id));
end$$;

alter table public.economic_designations enable row level security;
alter table public.economic_reviews enable row level security;
revoke all on public.economic_designations,public.economic_reviews from public,crm_app,crm_system,crm_worker;
grant select on public.economic_designations,public.economic_reviews to crm_app;
create policy economic_designated on public.economic_designations for select to crm_app using(
 workspace_id=public.revenue_workspace_id() and entity_id in (select p.reporting_entity_id from public.revenue_reporting_profiles p
   cross join lateral public.economic_scope(p.reporting_entity_id) a where a.can_channel)
 and exists(select from public.cost_commissions c where c.id=accrual_id and c.product_id is not null));
create policy economic_private on public.economic_reviews for select to crm_app using(
 workspace_id=public.revenue_workspace_id() and actor=app_auth.current_user_id()
 and entity_id in (select p.reporting_entity_id from public.revenue_reporting_profiles p
   cross join lateral public.economic_scope(p.reporting_entity_id) a where a.can_check and a.can_revenue)
 and public.economic_channel_clear(entity_id,starts,ends,currency) and public.cost_review_current(cost_review));

-- Latest proposal blocks coverage, but only approval can change attribution.
create view public.economic_channel with(security_invoker=true) as
 select x.workspace_id,x.id,x.organization_id,x.entry_type,x.source_type,x.currency,x.accrued_at,x.enrollment_id,c.product_id,c.cohort_id,
 x.commission_amount,coalesce(x.reverses_accrual_id,x.id) root_id,
 last_event.decision,coalesce(last_event.revision,0) revision,last_event.entity_id proposed,last_event.actor,
 last_event.basis,approved.entity_id,approved.revision assigned_revision
 from public.cost_commissions c join public.commission_accruals x on x.id=c.id
 left join lateral(select d.* from public.economic_designations d where d.workspace_id=x.workspace_id and d.accrual_id=coalesce(x.reverses_accrual_id,x.id)
   order by d.revision desc limit 1) last_event on true
 left join lateral(select d.* from public.economic_designations d where d.workspace_id=x.workspace_id and d.accrual_id=coalesce(x.reverses_accrual_id,x.id)
   and d.decision='APPROVE' order by d.revision desc limit 1) approved on true;
revoke all on public.economic_channel from public,crm_app,crm_system,crm_worker;
grant select on public.economic_channel to crm_app;

-- Store a review of an exact source fingerprint, never an editable result.
-- The invoker projection must independently match it again before use.
create function public.economic_commit(cmd jsonb,session_id uuid) returns jsonb
 language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 ws uuid:=public.revenue_workspace_id();usr uuid:=app_auth.current_user_id();ent uuid:=(cmd->>'entity')::uuid;
 op text:=cmd->>'op';target uuid:=(cmd->>'accrual')::uuid;prev public.economic_designations;old_entity uuid;
 rev int:=(cmd->>'revision')::int;scope record;earned public.commission_accruals;basis_in text:=trim(cmd->>'basis');
 req text:='econ-'||(cmd->>'requestKey')::uuid;sig text:=encode(sha256(convert_to(cmd::text,'UTF8')),'hex');
 prior public.mutation_receipts;result jsonb;cost_id uuid:=(cmd->>'costReview')::uuid;
 prod uuid:=(cmd->>'product')::uuid;h uuid:=(cmd->>'cohort')::uuid;lo date:=(cmd->>'from')::date;hi date:=(cmd->>'to')::date;
begin
 if ws is null or req is null or op is null or op not in ('PROPOSE','APPROVE','REJECT','REVIEW')
  or basis_in is null or char_length(basis_in) not between 1 and 500 or pg_column_size(cmd)>8192 or public.ai_active_session(ws,session_id) is not true then raise exception 'ECON_DENIED';end if;
 perform pg_advisory_xact_lock(hashtextextended(ws::text||'economics',0));
 perform 1 from public.workspace_memberships where user_id=usr and workspace_id=ws and status='ACTIVE' for share;
 if not found then raise exception 'ECON_DENIED';end if;
 perform 1 from public.revenue_authority_assignments where workspace_id=ws and user_id=usr and status='ACTIVE' for share;
 perform 1 from public.economic_mandates where workspace_id=ws and enabled for share;
 select * into scope from public.economic_scope(ent);
 if not found or (case when op='PROPOSE' then scope.can_propose else scope.can_check end) is not true then raise exception 'ECON_DENIED';end if;
 if op='REVIEW' then
  if scope.can_revenue is not true or public.cost_review_current(cost_id) is not true
   or not exists(select from public.cost_records c where c.workspace_id=ws and c.entity_id=ent and c.id=cost_id
      and c.starts=lo and c.ends=hi and c.currency=cmd->>'currency' and c.product_id=prod and c.cohort_id is not distinct from h)
   or public.economic_channel_clear(ent,lo,hi,cmd->>'currency') is not true then raise exception 'ECON_DENIED';end if;
 else
  select * into earned from public.commission_accruals x where x.workspace_id=ws and x.id=target and x.entry_type='EARNED'
   and not exists(select from public.economic_designations d where d.workspace_id=ws and d.accrual_id=target and public.cost_access(d.entity_id) is not true)
   and x.currency=any(scope.currencies) and public.channel_commercial_access(x.organization_id,false)
   and exists(select from public.cost_commissions c join public.student_enrollments e on e.id=x.enrollment_id
     join public.products p on p.id=c.product_id and p.archived_at is null where c.id=x.id and public.student_enrollment_access(to_jsonb(e),false));
  if not found then raise exception 'ECON_DENIED';end if;
  select entity_id into old_entity from public.economic_designations where workspace_id=ws and accrual_id=target and decision='APPROVE' order by revision desc limit 1;
  if old_entity is not null and not exists(select from public.economic_scope(old_entity) where case when op='PROPOSE' then can_propose else can_check end)
   then raise exception 'ECON_DENIED';end if;
  if op<>'REJECT' and exists(select from public.contract_specified_services where workspace_id=ws and contract_id=earned.contract_id and reporting_entity_id<>ent)
   then raise exception 'ECON_CONFLICT';end if;
 end if;
 select * into prior from public.mutation_receipts where workspace_id=ws and request_key=req;
 if found then
  if prior.operation<>'ECONOMICS' or prior.created_by is distinct from usr or prior.result->>'hash' is distinct from sig then raise exception 'ECON_CONFLICT';end if;
  return (prior.result-'hash')||jsonb_build_object('replayed',true);
 end if;
 if op='REVIEW' then
  insert into public.economic_reviews(workspace_id,entity_id,product_id,cohort_id,starts,ends,currency,cost_review,actor,stamp,coverage,basis,exclusions)
  values(ws,ent,prod,h,lo,hi,cmd->>'currency',cost_id,usr,cmd->>'stamp',cmd->>'coverage',basis_in,trim(cmd->>'exclusions')) returning id into target;
  rev:=1;
 else
  select * into prev from public.economic_designations where workspace_id=ws and accrual_id=target order by revision desc limit 1;
  if rev is distinct from coalesce(prev.revision,0) then raise exception 'ECON_CONFLICT';end if;
  if op='PROPOSE' then
   if prev.decision='PROPOSE' or old_entity=ent then raise exception 'ECON_CONFLICT';end if;
  elsif prev.decision is distinct from 'PROPOSE' or prev.entity_id<>ent or prev.actor=usr then raise exception 'ECON_DENIED';end if;
  rev:=rev+1;
  insert into public.economic_designations(workspace_id,accrual_id,revision,entity_id,decision,actor,basis)
    values(ws,target,rev,ent,op,usr,basis_in);
 end if;
 result:=jsonb_build_object('id',target,'revision',rev,'hash',sig);
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by) values(ws,req,'ECONOMICS',result,usr);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
 values(ws,usr,'ECON_'||op,'PRODUCT_ECONOMICS',target,jsonb_build_object('revision',rev));
 return result-'hash';
end$$;

revoke all on function public.economic_scope(uuid),public.economic_entities(),public.economic_channel_clear(uuid,date,date,text),public.economic_commit(jsonb,uuid)
 from public,crm_worker,crm_system;
grant execute on function public.economic_scope(uuid),public.economic_entities(),public.economic_channel_clear(uuid,date,date,text),public.economic_commit(jsonb,uuid) to crm_app;
