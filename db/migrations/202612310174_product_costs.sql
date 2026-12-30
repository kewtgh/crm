-- Management-only subledger. Approval and confirmation are one independent act.
create function public.cost_access(entity uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('app.aal',true)='aal2' and
 (public.revenue_has_authority(entity,'POLICY_OWNER') or public.revenue_has_authority(entity,'POLICY_APPROVER'))
 and exists(select from public.revenue_reporting_profiles where workspace_id=public.current_workspace_id() and reporting_entity_id=entity and status='ACTIVE')
$$;
revoke all on function public.cost_access(uuid) from public,crm_worker,crm_system;
grant execute on function public.cost_access(uuid) to crm_app;

create table public.cost_categories(
 workspace_id uuid not null,entity_id uuid not null,id uuid primary key default gen_random_uuid(),parent_id uuid,
 title text not null check(length(trim(title)) between 1 and 80 and title !~* '佣金|返佣|commission'),
 description text,position int not null default 0,enabled boolean not null default true,revision int not null default 1,
 unique(workspace_id,entity_id,id),
 foreign key(workspace_id,entity_id) references public.revenue_reporting_profiles(workspace_id,reporting_entity_id),
 foreign key(workspace_id,entity_id,parent_id) references public.cost_categories(workspace_id,entity_id,id)
);
create unique index cost_sibling on public.cost_categories(entity_id,parent_id,lower(title)) nulls not distinct;

-- Usage, external lines and signed reviews share a revision stream. Never store payroll identities.
create table public.cost_records(
 workspace_id uuid not null,entity_id uuid not null,id uuid primary key default gen_random_uuid(),
 number bigint generated always as identity,kind text not null check(kind in ('USAGE','COST','REVIEW')),
 title text not null check(length(trim(title)) between 1 and 120),maker uuid not null references app_auth.accounts,
 status text not null default 'DRAFT' check(status in ('DRAFT','PENDING','VERIFIED','POSTED','ALLOCATING','REVERSING','REVERSED','VOID','INSUFFICIENT','INCOMPLETE','SCOPED')),
 revision int not null default 1,created_at timestamptz not null default now(),
 product_id uuid,cohort_id uuid,plan_id uuid,item_id uuid,category_id uuid,
 occurred date,starts date,ends date,basis text,resource text,quantity numeric(14,4),unit text,
 behavior text not null default 'UNKNOWN' check(behavior in ('UNKNOWN','FIXED','VARIABLE','MIXED')),
 origin text,document text,line text,usage_id uuid,replaces uuid,
 rate numeric(16,6),rate_basis text,rate_from date,rate_to date,
 currency text,amount numeric(18,2),posted_at timestamptz,allocation int,adjusted_on date,
 expected text,checked text,limitations text,watermark bigint,commission_stamp text,
 check(ends>=starts and rate_to>=rate_from),
 check(amount>=0 and amount<'Infinity'::numeric and quantity>0 and quantity<'Infinity'::numeric and rate>0 and rate<'Infinity'::numeric),
 check(unit in ('HOUR','SESSION','DAY','PIECE','PERSON_VISIT')),
 check(cohort_id is null or product_id is not null),check(item_id is null or plan_id is not null),
 unique(workspace_id,entity_id,id),
 foreign key(workspace_id,entity_id) references public.revenue_reporting_profiles(workspace_id,reporting_entity_id),
 foreign key(workspace_id,product_id) references public.products(workspace_id,id),
 foreign key(workspace_id,cohort_id) references public.product_cohorts(workspace_id,id),
 foreign key(workspace_id,plan_id) references public.operating_plans(workspace_id,id),
 foreign key(plan_id,item_id) references public.operating_items(plan_id,id),
 foreign key(workspace_id,entity_id,category_id) references public.cost_categories(workspace_id,entity_id,id),
 foreign key(workspace_id,entity_id,usage_id) references public.cost_records(workspace_id,entity_id,id),
 foreign key(workspace_id,entity_id,replaces) references public.cost_records(workspace_id,entity_id,id)
);
create unique index cost_source on public.cost_records(workspace_id,kind,lower(origin),lower(document),lower(line))
 where status not in ('VOID','REVERSED');
create unique index cost_meter on public.cost_records(workspace_id,usage_id) where status not in ('VOID','REVERSED');
create unique index cost_replacement on public.cost_records(replaces) where status<>'VOID';
create index cost_book on public.cost_records(entity_id,kind,number desc);
create index cost_scope on public.cost_records(entity_id,currency,starts,ends);
create table public.cost_events(
 workspace_id uuid not null,entity_id uuid not null,record_id uuid not null,revision int not null,
 serial_id bigint generated always as identity,action text not null,actor uuid not null references app_auth.accounts,
 recorded timestamptz not null default clock_timestamp(),reason text not null check(length(trim(reason)) between 1 and 800),
 delta numeric(18,2),effective date,
 primary key(record_id,revision),
 foreign key(workspace_id,entity_id,record_id) references public.cost_records(workspace_id,entity_id,id)
);
create index cost_watermark on public.cost_events(entity_id,serial_id desc);
create table public.cost_splits(
 workspace_id uuid not null,entity_id uuid not null,record_id uuid not null,batch int not null,
 product_id uuid not null,cohort_id uuid,amount numeric(18,2) not null check(amount>0 and amount<'Infinity'::numeric),
 unique nulls not distinct(record_id,batch,product_id,cohort_id),
 foreign key(workspace_id,entity_id,record_id) references public.cost_records(workspace_id,entity_id,id),
 foreign key(record_id,batch) references public.cost_events(record_id,revision) deferrable initially deferred,
 foreign key(workspace_id,product_id) references public.products(workspace_id,id),
 foreign key(workspace_id,cohort_id) references public.product_cohorts(workspace_id,id)
);
do $$declare t text;begin
 foreach t in array array['cost_categories','cost_records','cost_events','cost_splits'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,crm_app,crm_worker,crm_system',t);
  execute format('grant select on public.%I to crm_app',t);
  execute format('create policy cost_entity on public.%I for select to crm_app using(workspace_id=(select public.current_workspace_id()) and public.cost_access(entity_id))',t);
 end loop;
end$$;

-- Conservative invalidation even if the observer can no longer see a channel.
create function public.cost_stamp() returns text language sql stable security definer set search_path=pg_catalog,public as $$
 select sum(hashtextextended(id::text,0))::text from public.commission_accruals
 where workspace_id=public.current_workspace_id()
$$;
revoke all on function public.cost_stamp() from public,crm_app,crm_worker,crm_system;
create function public.cost_review_current(target uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select from public.cost_records r where id=target and workspace_id=public.current_workspace_id() and status='SCOPED'
 and maker=app_auth.current_user_id() and public.cost_access(entity_id) and public.revenue_has_authority(entity_id,'POLICY_APPROVER')
 and commission_stamp is not distinct from public.cost_stamp()
 and not exists(select from public.cost_events e where e.entity_id=r.entity_id and e.serial_id>r.watermark and e.action<>'review'))
$$;
revoke all on function public.cost_review_current(uuid) from public,crm_worker,crm_system;
grant execute on function public.cost_review_current(uuid) to crm_app;

create view public.cost_balances with(security_invoker=true) as
 select r.*,case when status='REVERSED' then 0::numeric when posted_at is not null then amount end net,
 case when status='REVERSED' or product_id is not null then 0::numeric when posted_at is not null
 then amount-coalesce((select sum(s.amount) from public.cost_splits s where s.record_id=r.id and s.batch=r.allocation),0) end remaining
 from public.cost_records r;
create view public.cost_commissions with(security_invoker=true) as
 select x.id,x.currency,x.commission_amount,x.accrued_at,h.product_id,h.id cohort_id
 from public.commission_accruals x
 join public.organizations o on o.workspace_id=x.workspace_id and o.id=x.organization_id
 left join public.organization_business_profiles b on b.workspace_id=o.workspace_id and b.id=o.id
 left join public.student_enrollments e on e.workspace_id=x.workspace_id and e.id=x.enrollment_id and e.archived_at is null
 left join public.product_cohorts h on h.workspace_id=x.workspace_id and h.id=e.cohort_id and h.archived_at is null
 where public.current_crm_role() in ('ADMIN','SUPER_ADMIN') and current_setting('app.aal',true)='aal2'
 and x.workspace_id=public.current_workspace_id() and public.channel_commercial_access(x.organization_id,false)
 and o.archived_at is null and public.customer_subject_access('ORGANIZATION',o.id,false)
 and (coalesce(b.organization_type,o.organization_type) in ('SCHOOL','PARTNER') or b.roles && array['SCHOOL_ENTRY','REFERRAL_PARTNER','TOUR_PARTNER']::text[]);
revoke all on public.cost_commissions,public.cost_balances from public,crm_worker,crm_system;
grant select on public.cost_commissions,public.cost_balances to crm_app;

create function public.cost_commit(cmd jsonb,session_id uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 ws uuid:=public.current_workspace_id();actor uuid:=app_auth.current_user_id();ent uuid:=(cmd->>'entity')::uuid;
 req text:='cost-'||(cmd->>'requestKey')::uuid;sig text:=encode(sha256(convert_to(cmd::text,'UTF8')),'hex');
 prior public.mutation_receipts;result jsonb;op text:=cmd->>'op';target uuid:=(cmd->>'id')::uuid;
 rev int:=(cmd->>'revision')::int;why text:=nullif(trim(cmd->>'reason'),'');r public.cost_records;u public.cost_records;
 prod uuid:=(cmd->>'product')::uuid;batch_id uuid:=(cmd->>'cohort')::uuid;cat public.cost_categories;
 x jsonb;change numeric;adjustment date;total numeric:=0;today date;allowed text[];title_in text:=trim(cmd->>'title');
begin
 if req is null or op is null or why is null or pg_column_size(cmd)>32768 or public.ai_active_session(ws,session_id) is not true then raise exception 'COST_DENIED';end if;
 perform pg_advisory_xact_lock(hashtextextended(ws::text||'cost',0));
 select allowed_currencies,(now() at time zone business_timezone)::date into allowed,today from public.revenue_reporting_profiles
 where workspace_id=ws and reporting_entity_id=ent and status='ACTIVE' for share;
 if not found or public.cost_access(ent) is not true or public.revenue_has_authority(ent,
  case when op in ('confirm','reject','review') then 'POLICY_APPROVER' else 'POLICY_OWNER' end) is not true then raise exception 'COST_DENIED';end if;
 select * into prior from public.mutation_receipts where workspace_id=ws and request_key=req;
 if found then
  if prior.operation<>'COST' or prior.created_by is distinct from actor or prior.result->>'hash' is distinct from sig then raise exception 'COST_CONFLICT';end if;
  return (prior.result-'hash')||jsonb_build_object('replayed',true);
 end if;
 if op='category' then
  if target is null then
   if cmd->>'parent' is not null and not exists(select from public.cost_categories where workspace_id=ws and entity_id=ent and id=(cmd->>'parent')::uuid and enabled and parent_id is null) then raise exception 'COST_INVALID';end if;
   insert into public.cost_categories(workspace_id,entity_id,parent_id,title,description,position)
    values(ws,ent,(cmd->>'parent')::uuid,title_in,cmd->>'description',coalesce((cmd->>'position')::int,0)) returning * into cat;
  else
   update public.cost_categories set enabled=coalesce((cmd->>'enabled')::boolean,enabled),position=coalesce((cmd->>'position')::int,position),
    description=coalesce(cmd->>'description',description),revision=revision+1
   where workspace_id=ws and entity_id=ent and id=target and revision=rev returning * into cat;
   if not found then raise exception 'COST_CONFLICT';end if;
  end if;
  r.id:=cat.id;r.revision:=cat.revision;
 else
  if op in ('create','review') then
   r.id:=gen_random_uuid();r.workspace_id:=ws;r.entity_id:=ent;r.revision:=1;r.maker:=actor;r.status:='DRAFT';r.behavior:='UNKNOWN';
   r.kind:=case when op='review' then 'REVIEW' else cmd->>'kind' end;
   if op='create' and r.kind not in ('USAGE','COST') then raise exception 'COST_INVALID';end if;
   insert into public.cost_records(workspace_id,entity_id,id,kind,title,maker) values(ws,ent,r.id,r.kind,title_in,actor);
  else
   select * into r from public.cost_records where workspace_id=ws and entity_id=ent and id=target for update;
   if not found or rev is distinct from r.revision then raise exception 'COST_CONFLICT';end if;
   r.revision:=rev+1;
  end if;
  if op in ('create','edit','review') then
   if r.status<>'DRAFT' or r.maker<>actor then raise exception 'COST_LOCKED';end if;
   r.title:=title_in;r.product_id:=prod;r.cohort_id:=batch_id;r.starts:=(cmd->>'starts')::date;r.ends:=(cmd->>'ends')::date;
   r.basis:=nullif(trim(cmd->>'basis'),'');
   if r.kind<>'USAGE' then r.currency:=cmd->>'currency';end if;
   if r.kind<>'REVIEW' then
    r.occurred:=(cmd->>'occurred')::date;r.plan_id:=(cmd->>'plan')::uuid;
    r.origin:=nullif(upper(trim(cmd->>'origin')),'');r.document:=nullif(upper(trim(cmd->>'document')),'');r.line:=nullif(upper(trim(cmd->>'line')),'');
    if concat_ws(' ',r.origin,r.document,r.line,r.title) ~* '佣金|返佣|commission|accrual|(^| )CRM|[0-9a-f]{8}-[0-9a-f]{4}-' then raise exception 'COST_SOURCE';end if;
   end if;
   if r.kind='USAGE' then
    r.resource:=nullif(trim(cmd->>'resource'),'');r.item_id:=(cmd->>'item')::uuid;r.unit:=cmd->>'unit';
    if cmd->>'quantity' !~ '^[0-9]{1,10}([.][0-9]{1,4})?$' then raise exception 'COST_INVALID';end if;
    r.quantity:=(cmd->>'quantity')::numeric;
   elsif r.kind='COST' then
    r.category_id:=(cmd->>'category')::uuid;r.behavior:=coalesce(cmd->>'behavior','UNKNOWN');r.usage_id:=(cmd->>'usage')::uuid;
    r.replaces:=(cmd->>'replaces')::uuid;
    if r.replaces is null and exists(select from public.cost_records old where old.workspace_id=ws and old.kind='COST' and old.status='REVERSED' and old.origin=r.origin and old.document=r.document and old.line=r.line) then raise exception 'COST_SOURCE';end if;
    if r.replaces is not null and not exists(select from public.cost_records where workspace_id=ws and entity_id=ent and id=r.replaces and status='REVERSED' and currency=r.currency and origin=r.origin and document=r.document and line=r.line) then raise exception 'COST_SOURCE';end if;
    if cmd->>'amount' !~ '^[0-9]{1,16}([.][0-9]{1,2})?$' or cmd->>'rate' !~ '^[0-9]{1,10}([.][0-9]{1,6})?$' then raise exception 'COST_INVALID';end if;
    r.amount:=(cmd->>'amount')::numeric;r.rate:=(cmd->>'rate')::numeric;r.rate_basis:=nullif(trim(cmd->>'rateBasis'),'');
    r.rate_from:=(cmd->>'rateFrom')::date;r.rate_to:=(cmd->>'rateTo')::date;
    if r.usage_id is not null then
     select * into u from public.cost_records where workspace_id=ws and entity_id=ent and id=r.usage_id and status='VERIFIED';
     if not found or row(u.product_id,u.cohort_id,u.plan_id,u.occurred,u.starts,u.ends) is distinct from row(prod,batch_id,r.plan_id,r.occurred,r.starts,r.ends) then raise exception 'COST_SOURCE';end if;
     if r.rate is not null then
      if r.amount is not null or r.rate_basis is null or (u.starts>=r.rate_from and u.ends<=r.rate_to) is not true then raise exception 'COST_INVALID';end if;
      r.amount:=round(u.quantity*r.rate,2);
     end if;
    elsif r.rate is not null then raise exception 'COST_SOURCE';end if;
   else
    r.expected:=nullif(trim(cmd->>'expected'),'');r.checked:=nullif(trim(cmd->>'checked'),'');r.limitations:=nullif(trim(cmd->>'limitations'),'');
    r.status:=cmd->>'conclusion';
    if r.status not in ('INCOMPLETE','INSUFFICIENT','SCOPED') or prod is null or r.currency is null or r.starts is null or r.ends is null or r.ends>today
     or r.expected is null or r.checked is null or r.limitations is null or r.basis is null then raise exception 'COST_INVALID';end if;
    if r.status='SCOPED' and (
     not exists(select from public.cost_balances b where b.entity_id=ent and b.currency=r.currency and b.starts>=r.starts and b.ends<=r.ends and b.status='POSTED'
      and ((b.product_id=prod and (batch_id is null or b.cohort_id=batch_id)) or exists(select from public.cost_splits s where s.record_id=b.id and s.batch=b.allocation and s.product_id=prod and (batch_id is null or s.cohort_id=batch_id))))
     or exists(select from public.cost_balances b where b.entity_id=ent and b.kind<>'REVIEW' and b.status not in ('REVERSED','VOID')
      and (b.currency is null or b.currency=r.currency) and (b.starts is null or b.starts<=r.ends) and (b.ends is null or b.ends>=r.starts)
      and (b.product_id is null or b.product_id=prod)
      and (b.status not in ('POSTED','VERIFIED') or b.remaining>0 or b.starts<r.starts or b.ends>r.ends
       or (b.kind='USAGE' and not exists(select from public.cost_records c where c.usage_id=b.id and c.status='POSTED' and c.currency=r.currency))))
    ) then raise exception 'COST_INCOMPLETE';end if;
    select coalesce(max(serial_id),0) into r.watermark from public.cost_events where entity_id=ent;
    r.commission_stamp:=public.cost_stamp();
   end if;
  elsif op='submit' and r.status='DRAFT' and r.maker=actor then
   if r.occurred is null or r.starts is null or r.ends is null or r.basis is null or r.origin is null or r.document is null or r.line is null
    or (r.kind='USAGE' and (r.product_id is null or r.quantity is null or r.unit is null or r.resource is null))
    or (r.kind='COST' and (r.category_id is null or r.amount is null or r.currency is null)) then raise exception 'COST_INVALID';end if;
   r.status:='PENDING';
  elsif op='void' and (r.status='DRAFT' or (r.status='VERIFIED' and not exists(select from public.cost_records where usage_id=r.id and status not in ('REVERSED','VOID')))) then
   r.status:='VOID';
  elsif op='reverse' and r.status='POSTED' then
   adjustment:=(cmd->>'adjustment')::date;
   if adjustment is null or adjustment<r.occurred or adjustment>today then raise exception 'COST_INVALID';end if;
   r.adjusted_on:=adjustment;r.status:='REVERSING';
  elsif op='allocate' and r.status='POSTED' and r.product_id is null then
   if jsonb_array_length(cmd->'lines') not between 0 and 20 or cmd->'lines' is null then raise exception 'COST_INVALID';end if;
   for x in select value from jsonb_array_elements(cmd->'lines') loop
    if (x->>'amount' ~ '^[0-9]{1,16}([.][0-9]{1,2})?$') is not true or x- 'amount'-'product'-'cohort'<>'{}'::jsonb then raise exception 'COST_INVALID';end if;
    insert into public.cost_splits values(ws,ent,r.id,r.revision,(x->>'product')::uuid,(x->>'cohort')::uuid,(x->>'amount')::numeric);
    total:=total+(x->>'amount')::numeric;
   end loop;
   if total>r.amount then raise exception 'COST_EXCESS';end if;
   r.status:='ALLOCATING';
  elsif op in ('confirm','reject') and r.status in ('PENDING','ALLOCATING','REVERSING') then
   if actor=r.maker or exists(select from public.cost_events where record_id=r.id and revision=rev and cost_events.actor=app_auth.current_user_id()) then raise exception 'COST_DENIED';end if;
   if op='reject' then
    if r.status='REVERSING' then r.adjusted_on:=null;end if;
    r.status:=case when r.status='PENDING' then 'DRAFT' else 'POSTED' end;
   elsif r.status='PENDING' and r.kind='USAGE' then r.status:='VERIFIED';
   elsif r.status='REVERSING' then r.status:='REVERSED';change:=-r.amount;adjustment:=r.adjusted_on;
   else
    if r.status='ALLOCATING' then r.allocation:=rev;else r.posted_at:=clock_timestamp();change:=r.amount;end if;
    r.status:='POSTED';
   end if;
  else raise exception 'COST_LOCKED';end if;

  if op not in ('reverse','reject','void') and r.status<>'REVERSED' then
   if r.currency is not null and (r.currency=any(allowed) and r.currency in ('CNY','USD','HKD','TWD','EUR','GBP','JPY','SGD','AUD','CAD','CHF','NZD','KRW')) is not true
    or r.occurred>today or r.ends>today or not coalesce(isfinite(r.occurred),true) or not coalesce(isfinite(r.starts),true) or not coalesce(isfinite(r.ends),true) then raise exception 'COST_INVALID';end if;
   if r.product_id is not null and not exists(select from public.products where workspace_id=ws and id=r.product_id and archived_at is null for share)
    or r.cohort_id is not null and not exists(select from public.product_cohorts where workspace_id=ws and id=r.cohort_id and product_id=r.product_id and archived_at is null for share)
    or r.plan_id is not null and not exists(select from public.operating_plans where workspace_id=ws and id=r.plan_id and product_id=r.product_id and cohort_id is not distinct from r.cohort_id and status not in ('DRAFT','IN_REVIEW') for share)
    or r.item_id is not null and not exists(select from public.operating_items where plan_id=r.plan_id and id=r.item_id and unit is not null)
    or r.category_id is not null and (r.posted_at is null or op='confirm' and change is not null) and not exists(select from public.cost_categories c where c.id=r.category_id and c.entity_id=ent and c.enabled and not exists(select from public.cost_categories p where p.id=c.parent_id and not p.enabled))
   then raise exception 'COST_INVALID';end if;
   if (r.status='ALLOCATING' or r.allocation=rev) and exists(select from public.cost_splits s where s.record_id=r.id and s.batch=case when op='allocate' then r.revision else rev end
     and (not exists(select from public.products where workspace_id=ws and id=s.product_id and archived_at is null for share)
     or s.cohort_id is not null and not exists(select from public.product_cohorts where workspace_id=ws and product_id=s.product_id and id=s.cohort_id and archived_at is null for share))) then raise exception 'COST_INVALID';end if;
  end if;
  update public.cost_records set
   title=r.title,
   status=r.status,
   revision=r.revision,
   product_id=r.product_id,
   cohort_id=r.cohort_id,
   plan_id=r.plan_id,
   item_id=r.item_id,
   category_id=r.category_id,
   occurred=r.occurred,
   starts=r.starts,
   ends=r.ends,
   basis=r.basis,
   resource=r.resource,
   quantity=r.quantity,
   unit=r.unit,
   behavior=r.behavior,
   origin=r.origin,
   document=r.document,
   line=r.line,
   usage_id=r.usage_id,
   replaces=r.replaces,
   rate=r.rate,
   rate_basis=r.rate_basis,
   rate_from=r.rate_from,
   rate_to=r.rate_to,
   currency=r.currency,
   amount=r.amount,
   posted_at=r.posted_at,
   allocation=r.allocation,
   adjusted_on=r.adjusted_on,
   expected=r.expected,
   checked=r.checked,
   limitations=r.limitations,
   watermark=r.watermark,
   commission_stamp=r.commission_stamp
  where id=r.id;
  insert into public.cost_events(workspace_id,entity_id,record_id,revision,action,actor,reason,delta,effective)
   values(ws,ent,r.id,r.revision,op,actor,why,change,adjustment);
 end if;
 result:=jsonb_build_object('id',r.id,'revision',r.revision,'hash',sig);
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by) values(ws,req,'COST',result,actor);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
 values(ws,actor,'COST_'||upper(op),'MANAGEMENT_COST',r.id,jsonb_build_object('revision',r.revision));
 return result-'hash';
end$$;
revoke all on function public.cost_commit(jsonb,uuid) from public,crm_worker,crm_system;
grant execute on function public.cost_commit(jsonb,uuid) to crm_app;
