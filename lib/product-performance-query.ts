import type { PoolClient } from "pg";
import { hasCapability } from "./capabilities";
import type { AppRole } from "./roles";
import { metrics, pageSize, type Domain, type PerformanceFilter, type PerformanceResult } from "./product-performance";

// These are invoker queries on the authenticated transaction. Never use a worker pool.
const dimensions = `
p as materialized (
  select id,code,name_zh zh,name_en en from public.products
  where workspace_id=$1 and archived_at is null and (cardinality($2::uuid[])=0 or id=any($2))
), co as materialized (
  select c.id,c.product_id,c.code,c.name_zh zh,c.name_en en,c.capacity,c.target_enrollment target
  from public.product_cohorts c join p on p.id=c.product_id
  where c.workspace_id=$1 and c.archived_at is null and (cardinality($3::uuid[])=0 or c.id=any($3))
)`;

// One row per primary fact *before* projecting a metric. Commercial amounts never
// join a fan-out of payments, attributions, service results or enrollment history.
export const performanceSql = `with ${dimensions},
d as (
  select p.id,p.code,p.zh,p.en,p.code product,null::int capacity,null::int target
  from p where not $4 and (cardinality($3)=0 or exists(select from co where product_id=p.id))
  union all
  select co.id,co.code,co.zh,co.en,p.code,co.capacity,co.target from co join p on p.id=co.product_id where $4
),
e as materialized (
  select co.product_id pid,co.id cid,co.code,x.id,x.student_id,x.created_at,x.status
  from public.student_enrollments x join co on co.id=x.cohort_id
  where x.workspace_id=$1 and x.archived_at is null and $11
),
cases as materialized (
  select e.pid,e.cid,e.code,e.id enrollment_id,c.id,c.status,c.next_review_on
  from public.student_success_cases c join e on e.id=c.enrollment_id
  where c.workspace_id=$1 and c.archived_at is null
),
-- Avoid rescanning the same RLS-protected child table for every case when
-- planner estimates are sparse. Keep both workspace and case predicates.
support as materialized (
  select case_id,id,'goals' metric,null::date as day,status='ACHIEVED' achieved
  from public.student_success_goals where workspace_id=$1 and case_id=any(array(select id from cases))
    and status in ('ACHIEVED','NOT_ACHIEVED')
  union all
  select case_id,id,'risks',null,false from public.student_success_risk_signals
  where workspace_id=$1 and case_id=any(array(select id from cases)) and status in ('OPEN','MONITORING')
  union all
  select case_id,id,'interventions',null,false from public.student_success_interventions
  where workspace_id=$1 and case_id=any(array(select id from cases)) and status='ACTIVE'
  union all
  select case_id,id,'outcomes',occurred_on,false from public.student_success_outcomes
  where workspace_id=$1 and case_id=any(array(select id from cases)) and record_status='RECORDED'
    and occurred_on between $7::date and $8::date
),
partners as materialized (
  select o.id,o.name_zh zh,o.name_en en from public.organizations o
  left join public.organization_business_profiles b on b.id=o.id and b.workspace_id=o.workspace_id
  where $12 and o.workspace_id=$1 and o.archived_at is null and public.customer_subject_access('ORGANIZATION',o.id,false)
    and (coalesce(b.organization_type,o.organization_type) in ('SCHOOL','PARTNER')
      or b.roles && array['SCHOOL_ENTRY','REFERRAL_PARTNER','TOUR_PARTNER']::text[])
),
a as materialized (
  select e.*,x.attribution_type typ,x.source_organization_id org,
    case when x.source_organization_id is not null then 'partner'
         when x.source_referral_id is not null then 'referral'
         when x.source_event_id is not null then 'event'
         when x.source_campaign_id is not null then 'campaign'
         when x.source_contact_id is not null then 'contact' end source
  from public.enrollment_attributions x join e on e.id=x.enrollment_id
  where $12 and x.workspace_id=$1
),
links as materialized (
  select distinct l.contract_id,e.pid,e.cid from public.contract_enrollment_links l
  join e on e.id=l.enrollment_id where $5 and $13 and l.workspace_id=$1 and l.status='ACTIVE'
),
finance as materialized (
  select f.*,l.cid,public.contract_active_enrollment_count(f.contract_id) n
  from public.contract_finance_snapshot f join p on p.id=f.product_id
  left join links l on l.contract_id=f.contract_id and l.pid=p.id
  where $13 and f.workspace_id=$1 and f.currency=$6 and (not $5 or l.cid is not null)
),
allocated as materialized (select * from finance where not $5 or n=1),
pay as materialized (
  select f.product_id pid,f.cid,f.contract_id,f.contract_number,p.id,p.paid_at,p.amount
  from public.payments p join allocated f on f.contract_id=p.contract_id
  where p.workspace_id=$1 and p.currency=$6 and p.purpose='TRADE_RECEIPT' and p.status in ('CONFIRMED','REFUNDED')
),
posted as materialized (
  select x.id,x.contract_id,x.business_date,x.amount,x.reporting_entity_id,f.product_id,f.cid,f.contract_number
  from public.recognized_revenue_facts x join allocated f on x.contract_id=f.contract_id
  join public.contracts c on c.id=x.contract_id and c.workspace_id=x.workspace_id
  where $14 and x.workspace_id=$1 and x.currency=$6 and x.business_date between $7 and $8
    and public.can_access_owned_record(c.workspace_id,'CONTRACT',c.id,c.owner_id,false)
),
raw(pid,cid,key,unit,kind,id,label,en,day,amount) as (
  select o.product_id,o.cohort_id,v.key,o.id,'opportunity',o.id,o.title_zh,o.title_en,v.day,v.amount
  from public.opportunities o join p on p.id=o.product_id
  cross join lateral (values
    ('open',o.stage not in ('WON','LOST'),null::date,1::numeric),
    ('openValue',o.stage not in ('WON','LOST') and o.currency=$6,null,o.amount),
    (lower(o.stage),o.stage not in ('WON','LOST'),null,1),
    (lower(o.stage),o.stage in ('WON','LOST') and o.closed_at is not null,o.closed_at::date,1)
  ) v(key,ok,day,amount)
  where $15 and o.workspace_id=$1 and o.archived_at is null and v.ok
    and (not $5 or exists(select from co where id=o.cohort_id and product_id=p.id))
    and (public.customer_subject_access('ORGANIZATION',o.organization_id,false)
      or public.customer_subject_access('HOUSEHOLD',o.household_id,false)
      or public.active_contact_subject_access(o.buyer_contact_id,false))
  union all
  select p.id,q.cohort_id,'quotes',q.id,'quote',q.id,q.quote_number,null,null,1
  from public.quotes q join p on p.id=q.product_id
  where $16 and q.workspace_id=$1 and q.archived_at is null
    and (not $5 or exists(select from co where id=q.cohort_id and product_id=p.id))
  union all
  select e.pid,e.cid,v.key,v.unit,'enrollment',e.id,e.code,null,v.day,1
  from e cross join lateral (values ('enrollments',e.id,null::date),('students',e.student_id,null),
    (lower(e.status),e.id,null),('created',e.id,e.created_at::date)) v(key,unit,day)
  union all
  select e.pid,e.cid,case h.to_status when 'ACTIVE' then 'activated' when 'COMPLETED' then 'finished'
    when 'WITHDRAWN' then 'exits' when 'CANCELLED' then 'cancels' end,e.id,'enrollment',e.id,e.code,null,h.changed_at::date,1
  from public.student_enrollment_status_history h join e on h.enrollment_id=e.id
  where h.workspace_id=$1 and h.from_status is not null and h.changed_at >= $7::date and h.changed_at < $8::date+1
  union all
  select e.pid,e.cid,'entered',m.id,'enrollment',e.id,e.code,null,m.actual_on,1
  from public.student_progress_tracking m join e on m.enrollment_id=e.id
  where m.workspace_id=$1 and m.kind='MATRICULATION' and m.status='CONFIRMED' and m.actual_on is not null
  union all
  select f.product_id,f.cid,v.key,f.contract_id,'contract',f.contract_id,f.contract_number,null,null,v.amount
  from finance f cross join lateral (values
    ('contracts',true,1::numeric),('shared',f.n>1,1),
    ('contracted',true,f.contracted::numeric),('collected',true,f.collected::numeric),('applied',true,f.applied_cash::numeric),
    ('receivable',f.has_schedule,f.receivable::numeric),('outstanding',f.has_schedule,f.outstanding::numeric),
    ('overdue',f.has_schedule,f.overdue::numeric)
  ) v(key,ok,amount)
  where v.ok and (not $5 or f.n=1 or v.key in ('contracts','shared'))
  union all
  select pid,cid,'receipts',id,'contract',contract_id,contract_number,null,paid_at::date,amount
  from pay where paid_at is not null
  union all
  select p.pid,p.cid,'refunds',r.id,'contract',p.contract_id,p.contract_number,null,r.refunded_at::date,r.amount
  from public.refunds r join pay p on p.id=r.payment_id
  where r.workspace_id=$1 and r.status='PAID' and r.refunded_at is not null
  union all
  select product_id,cid,'revenue',id,'contract',contract_id,contract_number,null,business_date,amount
  from posted where (select count(distinct reporting_entity_id) from posted)=1
  union all
  select a.pid,a.cid,v.key,a.id,'enrollment',a.id,a.code,null,null,1
  from a cross join lateral (values(lower(a.typ)),(case when a.typ='PRIMARY' then a.source end)) v(key)
  union all
  select e.pid,e.cid,'commission',x.id,'enrollment',e.id,e.code,null,x.accrued_at::date,x.commission_amount
  from public.commission_accruals x join e on e.id=x.enrollment_id join partners b on b.id=x.organization_id
  where $17 and x.workspace_id=$1 and x.currency=$6 and public.channel_commercial_access(x.organization_id,false)
  union all
  select c.pid,c.cid,v.key,c.id,'case',c.id,c.code,null,null,1
  from cases c cross join lateral (values
    ('serving',c.status='ACTIVE'),('closed',c.status in ('COMPLETED','CLOSED')),
    ('review',c.status in ('PLANNING','ACTIVE') and c.next_review_on<=current_date+7)
  ) v(key,ok) where v.ok
  union all
  select c.pid,c.cid,v.key,s.id,'case',c.id,c.code,null,s.day,1 from cases c
  join support s on s.case_id=c.id
  cross join lateral (values (s.metric),(case when s.achieved then 'achieved' end)) v(key)
  union all
  select e.pid,e.cid,v.key,f.id,'enrollment',e.id,e.code,null,f.created_at::date,1
  from public.report_feedback f join public.report_grants g on g.id=f.grant_id and g.workspace_id=f.workspace_id
  join public.student_reports r on r.id=g.report_id and r.workspace_id=g.workspace_id
  join e on e.id=r.enrollment_id and e.student_id=r.student_id
  cross join lateral (values ('feedback'),(case when f.handled_at is null then 'pending' end)) v(key)
  where $18 and f.workspace_id=$1
),
facts as materialized (
  select *,case when $4 then cid else pid end dim
  from raw where key is not null and (day is null or day between $7::date and $8::date)
),
-- Count students, shared contracts, assisted enrollments and transitions at their
-- own grain. In particular an enrollment may reopen in a second month.
summary as (
  select dim,key,case when key in ('students','contracts','shared','assist','primary','activated','finished','exits','cancels')
    then count(distinct unit)::text else sum(amount)::text end v
  from facts group by grouping sets ((key),(dim,key))
), totals as (
  select dim,jsonb_object_agg(key,v) vals from summary group by dim
), series as (
  select date_trunc('month',day) m,key,case when key in ('activated','finished','exits','cancels')
    then count(distinct unit)::text else sum(amount)::text end v
  from facts where day is not null group by 1,2
), details as materialized (
  select distinct on (unit) unit,kind,id,pid,label,en,day,amount::text amount
  from facts where key=$9 order by unit,day desc,id
), detail_page as materialized (
  select * from details order by day desc,unit limit ${pageSize} offset $19
), student_names as materialized (
  select e.id,p.name_zh student_name_zh,p.name_en student_name_en from e
  join public.students s on s.id=e.student_id and s.workspace_id=$1
  join public.contacts p on p.id=s.person_id and p.workspace_id=$1
  where e.id=any(array(
    select id from detail_page where kind='enrollment'
    union all select c.enrollment_id from detail_page t join cases c on c.id=t.id where t.kind='case'
  ))
)
select
 (select count(*)::int from d) total,
 (select vals from totals where dim is null) totals,
 (select jsonb_agg(x) from (
   select d.*,coalesce(t.vals,'{}') "values" from d left join totals t on t.dim=d.id
   order by d.product,d.code,d.id limit ${pageSize} offset $10
 ) x) rows,
 (select jsonb_agg(x) from (
   select to_char(m,'YYYY-MM') as month,coalesce(jsonb_object_agg(s.key,s.v) filter(where s.key is not null),'{}') "values"
   from generate_series(date_trunc('month',$7::date::timestamp),$8::date::timestamp,'1 month') g(m)
   left join series s using(m) group by m order by m
 ) x) months,
 (select jsonb_agg(x) from (
   select b.zh,b.en,count(distinct a.id) filter(where typ='PRIMARY') "primary",
     count(distinct a.id) filter(where typ='ASSIST') assist
   from a join partners b on b.id=a.org group by b.id,b.zh,b.en order by 3 desc,4 desc,b.id limit 10
 ) x) partners,
 (select count(*)::int from details) "detailCount",
 (select jsonb_agg(x) from (
   select t.kind,t.id,concat_ws(' · ',t.label,nullif(e.student_name_zh,'')) label,
     concat_ws(' · ',coalesce(t.en,t.label),nullif(e.student_name_en,'')) en,p.code,t.day,t.amount
   from detail_page t join p on p.id=t.pid
   left join cases c on t.kind='case' and t.id=c.id
   left join student_names e on t.kind in ('case','enrollment') and e.id=coalesce(c.enrollment_id,t.id)
   order by t.day desc,t.unit
 ) x) details
where public.is_workspace_member($1) and public.current_crm_role()=$20
  and (cardinality($2)=0 or cardinality($2)=(select count(*) from p))
  and (cardinality($3)=0 or cardinality($3)=(select count(*) from co))`;

export async function readPerformance(client: PoolClient, ws:string, role:AppRole, input:PerformanceFilter) {
  const byCohort = input.group==="cohort";
  const cohortScope = byCohort || input.cohorts.length>0;
  const education = hasCapability(role,"education.view");
  const commercial = hasCapability(role,"finance.view") && hasCapability(role,"contracts.view");
  const sales = hasCapability(role,"opportunities.view");
  const manager = ["SUPER_ADMIN","ADMIN","SALES_DIRECTOR","SALES_MANAGER"].includes(role);
  if (cohortScope && !education || input.picker==="cohort" && !education) return null;

  // Keep option search independent of the cost of analytics. Resolve all
  // requested IDs in the same authorized product/cohort hierarchy.
  const {rows:[scope]} = await client.query(`with ${dimensions}
    select current_date::text today,(current_date-29)::text start,current_setting('TimeZone') timezone,
      (select jsonb_agg(p order by code,id) from p where id=any($2)) products,
      (select jsonb_agg(co order by code,id) from co where id=any($3)) cohorts,
      public.report_manager() feedback,
      ($5::boolean or exists(select from public.contracts where workspace_id=$1)) financial
    where public.is_workspace_member($1) and public.current_crm_role()=$4
     and public.current_workspace_id()=$1`,
    [ws,input.products,input.cohorts,role,["SUPER_ADMIN","ADMIN","SALES_DIRECTOR"].includes(role)]);
  if (!scope || (scope.products?.length??0)!==input.products.length ||
    (scope.cohorts?.length??0)!==input.cohorts.length) return null;

  if (input.picker) {
    const {rows} = await client.query(`with ${dimensions}
      select id,code,zh,en from ${input.picker==="product"?"p":"co"}
      where strpos(lower(concat_ws(' ',code,zh,en)),lower($4))>0
      order by code,id limit ${pageSize+1} offset $5`,
      [ws,input.picker==="product"?[]:input.products,[],input.search,(input.page-1)*pageSize]);
    return {items:rows.slice(0,pageSize),more:rows.length>pageSize};
  }
  const from = input.from ?? scope.start, to = input.to ?? scope.today;
  const finance = commercial && Boolean(scope.financial);
  const access: Record<Domain,boolean> = {
    education,sales,quotes:commercial,finance,channel:sales && education,
    recognition:finance && hasCapability(role,"revenue.recognition.view"),
    commission:education && manager,feedback:education && Boolean(scope.feedback)
  };
  if (input.detail && !access[metrics[input.detail][0]]) return null;
  const args = [ws,input.products,input.cohorts,byCohort,cohortScope,input.currency,from,to,
    input.detail??null,(input.page-1)*pageSize,education,access.channel,finance,access.recognition,
    sales,commercial,access.commission,access.feedback,(input.detailPage-1)*pageSize,role];
  const {rows:[result]} = await client.query(performanceSql,args);
  if(!result)return null;
  return {
    from,to,today:scope.today,timezone:scope.timezone,currency:input.currency,cohortScope,
    allowed:(Object.keys(access) as Domain[]).filter(domain=>access[domain]),
    products:scope.products??[],cohorts:scope.cohorts??[],total:result.total,page:input.page,
    totals:result.totals??{},rows:result.rows??[],months:result.months,partners:result.partners??[],
    detailCount:result.detailCount,details:result.details??[]
  } satisfies PerformanceResult;
}
