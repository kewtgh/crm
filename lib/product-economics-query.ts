// One statement and one RLS snapshot per comparison, including adjacent periods.
// All interpolations are static SQL branches. No identifier comes from a request.
const dimensions=`
with scope as materialized (
 select a.*,app_auth.current_user_id() actor,public.current_workspace_id() ws
 from public.economic_scope($1) a where $6=any(a.currencies)
), dimensions as materialized (
 select p.id pid,h.id cid,concat_ws(' · ',p.code,nullif(p.name_zh,p.code),case when p.name_en is distinct from p.name_zh then nullif(p.name_en,p.code) end,
   h.code,nullif(h.name_zh,h.code),case when h.name_en is distinct from h.name_zh then nullif(h.name_en,h.code) end) label
 from public.products p left join public.product_cohorts h on h.product_id=p.id and h.id=any($3::uuid[]) and h.archived_at is null
 where p.id=any($2::uuid[]) and p.archived_at is null and (cardinality($3::uuid[])=0 or h.id is not null)
), windows(n,lo,hi) as (values(0,$4::date,$5::date),(1,$4::date-($5::date-$4::date+1),$4::date-1)),
d as materialized (
 select row_number() over(order by n,pid,cid) k,w.*,p.*,s.* from scope s cross join dimensions p cross join windows w
 where $5::date-$4::date between 0 and 365
 and (select count(*) from dimensions)=greatest(cardinality($2::uuid[]),cardinality($3::uuid[]))
)`;

// A service line must agree with the commercial identity. Never fan out a
// contract over links. The count function sees active links even if hidden.
const income=`
, facts as materialized (
 select w.n,x.id,x.contract_id,x.business_date,x.amount,x.fact_kind,x.source_basis_digest,
 c.id is not null authorized,f.contract_number,x.specified_service_id,
 case when c.id is not null and f.product_id is not null
  and ((s.id is not null and s.product_id=f.product_id and
   (s.source_quote_version_id is null and c.quote_id is null or
    (q.id=c.source_quote_version_id and q.bundle_id is null and jsonb_array_length(q.line_items)=1 and s.source_quote_line_reference='LINE_1')))
   or (not a.can_cost and c.quote_id is null)) then f.product_id end pid,
 s.cohort_id service_cohort,public.contract_active_enrollment_count(x.contract_id) links
 from scope a join public.recognized_revenue_facts x on a.can_revenue and x.workspace_id=a.ws and x.reporting_entity_id=$1 and x.currency=$6
 join windows w on x.business_date between w.lo and w.hi
 left join public.contracts c on c.id=x.contract_id and public.can_access_owned_record(c.workspace_id,'CONTRACT',c.id,c.owner_id,false)
 left join public.contract_finance_snapshot f on f.contract_id=c.id and f.currency=x.currency
 left join public.contract_specified_services s on s.id=x.specified_service_id and s.contract_id=c.id and s.reporting_entity_id=x.reporting_entity_id
 left join public.quote_versions q on q.id=s.source_quote_version_id
), earnings as materialized (
 select f.*,case when f.pid is not null then e.id end enrollment_id,case when h.product_id=f.pid and (f.service_cohort is null or f.service_cohort=h.id) then h.id end cid
 from facts f left join public.contract_enrollment_links l on f.links=1 and l.contract_id=f.contract_id and l.status='ACTIVE'
 left join public.student_enrollments e on e.id=l.enrollment_id and e.archived_at is null
 left join public.product_cohorts h on h.id=e.cohort_id and h.archived_at is null
), rev as (
 select d.k,coalesce(bool_and(f.authorized),true) authorized,
 case when coalesce(bool_and(f.authorized),true) then sum(f.amount) filter(where f.pid=d.pid and (d.cid is null or f.cid=d.cid)) end revenue,
 coalesce(bool_or(f.id is not null and (f.pid is null or (d.cid is not null and f.cid is null))),false) ambiguous,
 jsonb_agg(to_jsonb(f)-'contract_number'-'n' order by f.id) evidence
 from d left join earnings f on f.n=d.n and (f.pid=d.pid or f.pid is null) group by d.k
)`;

const expense=`
, balances as materialized (
 select w.n,r.id,r.product_id pid,r.cohort_id cid,r.status,r.revision,r.number,r.starts,r.ends,r.title,
 r.net,r.remaining,r.allocation,r.unit,r.quantity,r.usage_id,r.rate,r.kind,r.currency,
 r.starts>=w.lo and r.ends<=w.hi inside
 from scope a join public.cost_balances r on a.can_cost and r.workspace_id=a.ws and r.entity_id=$1
 join windows w on (r.ends is null or r.ends>=w.lo) and (r.starts is null or r.starts<=w.hi)
 where r.kind<>'REVIEW' and r.status<>'VOID' and (r.currency is null or r.currency=$6)
 and (r.product_id=any($2) or r.product_id is null)
), portions as materialized (
 select b.n,b.id,b.number,b.pid,b.cid,b.title,b.starts,b.ends,b.net amount,b.status,b.allocation
 from balances b where b.kind='COST' and b.pid is not null and b.inside and b.net is not null
 union all
 select b.n,b.id,b.number,s.product_id,s.cohort_id,b.title,b.starts,b.ends,s.amount,b.status,b.allocation
 from balances b join public.cost_splits s on s.record_id=b.id and s.batch=b.allocation and s.entity_id=$1
 where b.kind='COST' and b.pid is null and b.inside and b.net is not null and b.status<>'REVERSED'
), confirmed as (
 select w.n,sum(b.net) total from windows w join scope a on a.can_cost
 join public.cost_balances b on b.workspace_id=a.ws and b.entity_id=$1 and b.kind='COST' and b.currency=$6
 and b.posted_at is not null and b.starts>=w.lo and b.ends<=w.hi group by w.n
), attributed as (
 select d.k,sum(p.amount) cost,jsonb_agg(jsonb_build_array(p.id,p.pid,p.cid,p.amount,p.allocation,p.status) order by p.id,p.pid,p.cid) evidence
 from d left join portions p on p.n=d.n and p.pid=d.pid and (d.cid is null or p.cid=d.cid) group by d.k
), consumption as materialized (
 select u.*,b.net billed,b.id priced from balances u
 left join balances b on b.n=u.n and b.usage_id=u.id and b.status='POSTED' and b.rate is not null and b.inside
 and b.pid=u.pid and b.cid is not distinct from u.cid and b.starts=u.starts and b.ends=u.ends
 where u.kind='USAGE' and u.status='VERIFIED' and u.inside
), hours as (
 select d.k,sum(u.quantity) actual,sum(u.quantity) filter(where u.priced is not null) denominator,sum(u.billed) numerator,
 bool_or(u.priced is null and u.id is not null) unpriced,
 jsonb_agg(jsonb_build_array(u.id,u.quantity,u.revision,u.priced) order by u.id) evidence
 from d left join consumption u on u.n=d.n and u.pid=d.pid and (d.cid is null or u.cid=d.cid) and u.unit='HOUR'
 group by d.k
), gaps as (
 select d.k,sum(b.remaining) filter(where b.inside) unallocated,
 coalesce(bool_or(b.inside=false and b.status<>'REVERSED'),false) crossing,
 coalesce(bool_or(b.status not in ('VERIFIED','POSTED','REVERSED')),false) pending
 from d left join balances b on b.n=d.n and (b.pid is null or b.pid=d.pid) group by d.k
), checked as (
 select d.k,r.id,public.cost_review_current(r.id) valid
 from d left join lateral (
 select x.id from public.cost_records x where d.can_cost and x.entity_id=$1 and x.maker=d.actor and x.kind='REVIEW'
 and x.product_id=d.pid and x.cohort_id is not distinct from d.cid and x.starts=d.lo and x.ends=d.hi and x.currency=$6
 order by x.number desc limit 1) r on true
)`;

const commission=`
, clearance as materialized (
 select w.*,a.tz,a.can_channel and public.economic_channel_clear($1,w.lo,w.hi,$6) ok from scope a cross join windows w
), channel as materialized (
 select w.n,x.id,x.organization_id,x.product_id pid,x.cohort_id cid,case when (select mandated from public.economic_scope(x.entity_id)) then x.entity_id end entity_id,x.revision,x.root_id,x.enrollment_id,x.commission_amount amount,
 x.entry_type,x.source_type,x.proposed,x.actor,x.decision,x.basis,(x.accrued_at at time zone w.tz)::date as day
 from clearance w join public.economic_channel x on w.ok and x.currency=$6
 and x.accrued_at>=w.lo::timestamp at time zone w.tz and x.accrued_at<(w.hi+1)::timestamp at time zone w.tz
 where x.product_id=any($2) or x.product_id is null
), commissions as (
 select d.k,w.ok,sum(x.amount) filter(where x.pid=d.pid and x.entity_id=$1) assigned,
 sum(x.amount) filter(where x.pid=d.pid and x.entity_id is null) unresolved,
 sum(x.amount) filter(where x.pid=d.pid) channel_net,
 coalesce(bool_or(x.id is not null and (x.pid is null or x.entity_id is null or x.decision='PROPOSE')),false) incomplete,
 jsonb_agg(to_jsonb(x)-'basis'-'actor'-'n' order by x.id) evidence
 from d join clearance w using(n) left join channel x on x.n=d.n and (x.pid is null or x.pid=d.pid and (d.cid is null or d.cid=x.cid))
 group by d.k,w.ok
)`;

const admission=`
, rules as materialized (
 select d.*,r.authorized,r.revenue,r.ambiguous,c.cost,all_cost.total confirmed,g.unallocated,g.crossing,g.pending,u.actual,u.numerator,u.denominator,u.unpriced,
 case when u.denominator>0 then round(u.numerator/u.denominator,2) end hourly,
 m.assigned,m.unresolved,m.channel_net,m.ok,m.incomplete,v.id cost_review,v.valid,
 case when m.assigned is null then 'NONE_APPLICABLE' else 'ALL_EARNED' end coverage,
 case when not (can_cost and r.authorized and can_revenue and can_channel and m.ok) then 'RESTRICTED'
      when r.ambiguous then 'UNATTRIBUTED'
      when r.revenue is null then 'NO_REVENUE'
      when g.crossing then 'CROSSING'
      when g.unallocated>0 then 'BALANCE'
      when g.pending or u.unpriced then 'PENDING'
      when c.cost is null or not v.valid then 'COST_REVIEW'
      when m.incomplete then 'COMMISSION'
      when not mandated then 'POLICY'
      when not can_check then 'RESTRICTED'
      else 'REVIEW' end gate,
 encode(sha256(convert_to(jsonb_build_array('MANAGEMENT_1',ws,$1,d.pid,d.cid,lo,hi,$6,d.actor,d.tz,public.economic_policy_stamp($1),
  (select jsonb_agg(jsonb_build_array(a.id,a.revision) order by a.id) from public.revenue_authority_assignments a
    where a.user_id=d.actor and a.status='ACTIVE' and (a.effective_to is null or a.effective_to>now()) and a.effective_from<=now()),
  v.id,r.evidence,c.evidence,m.evidence,u.evidence)::text,'UTF8')),'hex') fingerprint
 from d join rev r using(k) join attributed c using(k) join commissions m using(k) join gaps g using(k)
 join checked v using(k) join hours u using(k) left join confirmed all_cost on all_cost.n=d.n
), measures as materialized (
 select r.*,v.basis,v.exclusions,v.recorded,v.id approval,case when v.id is not null then revenue-cost-coalesce(assigned,0) end contribution,
 case when v.id is not null then coalesce(assigned,0) else assigned end commission,
 case when not ambiguous and not crossing then revenue-cost end difference
 from rules r left join public.economic_reviews v on r.gate='REVIEW' and v.entity_id=$1 and v.actor=r.actor
 and v.product_id=r.pid and v.cohort_id is not distinct from r.cid and v.starts=r.lo and v.ends=r.hi and v.currency=$6
 and v.rule='MANAGEMENT_1' and v.cost_review=r.cost_review and v.stamp=r.fingerprint and v.coverage=r.coverage
), metrics as (
 select k,n,pid,cid,label,lo::text,hi::text,can_cost,can_revenue and authorized can_revenue,ok channel_access,can_propose,can_check,mandated,
 revenue::text,cost::text,confirmed::text,unallocated::text,commission::text,channel_net::text,unresolved::text,difference::text,contribution::text,
 (case when revenue>0 then round(contribution*100/revenue,2) end)::text rate,
 actual::text,numerator::text,denominator::text,hourly::text,unpriced,authorized and ambiguous ambiguous,crossing,pending,incomplete,valid,cost_review,
 case when approval is not null then 'ELIGIBLE' else gate end gate,coverage,basis,exclusions,recorded::text,
 case when gate='REVIEW' then fingerprint end stamp
 from measures
), changes as (
 select a.pid,a.cid,z.metric,z.present::text,z.previous::text,
 case when z.comparable then (z.present-z.previous)::text end delta,
 case when z.comparable and z.previous>0 then round(100*(z.present-z.previous)/z.previous,2)::text end percent
 from measures a join measures b on a.pid=b.pid and a.cid is not distinct from b.cid and a.n=0 and b.n=1
 cross join lateral (values
 ('revenue',a.revenue,b.revenue,not (a.ambiguous or b.ambiguous)),
 ('cost',a.cost,b.cost,not (a.crossing or b.crossing or a.pending or b.pending)),
 ('difference',a.difference,b.difference,a.valid and b.valid),
 ('commission',a.commission,b.commission,a.approval is not null and b.approval is not null),
 ('contribution',a.contribution,b.contribution,true),
 ('hourly',a.hourly,b.hourly,not (a.unpriced or b.unpriced))
 ) z(metric,present,previous,comparable)
), portfolio as (
 -- Dimensions are unique and disjoint. Totals cover the entire selection,
 -- including splits at their target grain, independent of evidence pagination.
 select (case when bool_and(revenue is not null and not ambiguous) then sum(revenue) end)::text revenue,
 (case when bool_and(cost is not null and not crossing) then sum(cost) end)::text cost,
 (case when bool_and(contribution is not null) then sum(contribution) end)::text contribution
 from measures where n=0
)`;
const sources={
 revenue:`select distinct x.id,x.business_date::text as day,x.amount::text,x.fact_kind kind,x.contract_number label,x.contract_id,x.enrollment_id
 from earnings x join d on x.n=0 and d.n=0 and x.pid=d.pid and (d.cid is null or d.cid=x.cid) where exists(select from rev where k=d.k and authorized)`,
 costs:`select p.id,p.starts::text as day,p.amount::text,p.status kind,'#'||p.number||' · '||p.title label,p.pid,p.cid,p.allocation
 from portions p join d on p.n=0 and d.n=0 and p.pid=d.pid and (d.cid is null or d.cid=p.cid)`,
 usage:`select u.id,u.starts::text as day,u.billed::text amount,u.unit kind,u.title label,u.quantity::text,u.priced
 from consumption u join d on u.n=0 and d.n=0 and u.pid=d.pid and (d.cid is null or d.cid=u.cid)`,
 channels:`select x.id,x.day::text as day,x.amount::text,x.entry_type kind,x.source_type label,x.revision,x.organization_id,x.enrollment_id,x.decision,
 (x.proposed=$1) proposed,(x.entity_id=$1) assigned,x.basis,x.root_id,
 d.can_propose and x.entry_type='EARNED' and x.entity_id is distinct from $1 and x.decision is distinct from 'PROPOSE' proposal,
 d.can_check and x.entry_type='EARNED' and x.proposed=$1 and x.actor<>d.actor and x.decision='PROPOSE' decision_allowed,
 (select string_agg('#'||revision||' · '||decision||' · '||recorded::date||' · '||basis,chr(10) order by revision desc)
   from (select revision,decision,recorded,basis from public.economic_designations e
    where e.workspace_id=d.ws and e.accrual_id=x.root_id order by e.revision desc limit 5) decisions) history
 from channel x join d on d.n=0 and x.n=0 and x.pid=d.pid and (d.cid is null or x.cid=d.cid)`
};

export function economicsQuery(source:keyof typeof sources){
 return dimensions+income+expense+commission+admission+`
 select (select jsonb_agg(to_jsonb(m)-'k' order by m.n,m.label,m.pid,m.cid) from metrics m) rows,
 (select jsonb_agg(z order by z.pid,z.cid,z.metric) from changes z) changes,
 (select to_jsonb(p) from portfolio p) total,now()::text observed,
 (select jsonb_agg(y) from (select * from (`+sources[source]+`) s order by day desc,id`+(source==='costs'?',pid,cid':'')+` limit 21 offset $7) y) items`;
}

// Only independent L1 projections survive a failed combined statement.
export const fallbackQueries=[
 dimensions+income+` select pid,cid,n,label,lo::text,hi::text,can_revenue and authorized can_revenue,revenue::text,authorized and ambiguous ambiguous from d join rev using(k)`,
 dimensions+expense+` select pid,cid,n,label,lo::text,hi::text,can_cost,cost::text from d join attributed using(k)`,
 dimensions+commission+` select pid,cid,n,label,lo::text,hi::text,ok channel_access,assigned::text commission from d join commissions using(k)`
];
