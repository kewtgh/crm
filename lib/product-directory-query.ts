// Same price intervals, explicit payment links and distinct buyer tuples as
// product_catalog_snapshot. Only expand descriptions for the requested window.
export const directorySql=`with
    p as materialized (
      select id,lifecycle_status status,is_default,name_en,
        ($2='ALL' or lifecycle_status=$2) and strpos(lower(concat_ws(' ',name_zh,name_en,code)),lower($3))>0 matches
      from public.products where workspace_id=$1 and archived_at is null
    ), prices as (
      select pp.product_id,jsonb_agg(jsonb_build_object('currency',currency,'amount',amount,'effectiveFrom',effective_from)
        order by currency<>'CNY',currency) items
      from public.product_prices pp join p on p.id=pp.product_id
      where pp.workspace_id=$1 and effective_from<=current_date and (effective_to is null or effective_to>=current_date)
      group by pp.product_id
    ), visible_contracts as materialized (
      -- Evaluate contract RLS once for the workspace, shared by receipts and buyer counts.
      select id,workspace_id,product_id,organization_id,household_id,buyer_contact_id
      from public.contracts where workspace_id=$1
    ), pay as materialized (
      select x.product_id,x.currency,sum(greatest(x.amount-coalesce(x.refunded_amount,0),0)) revenue,
        count(distinct (c.organization_id,c.household_id,c.buyer_contact_id)) customers
      from public.payments x join visible_contracts c on c.id=x.contract_id and c.workspace_id=x.workspace_id
      join p on p.id=x.product_id where x.workspace_id=$1 and x.status='CONFIRMED' group by 1,2
    ), units as (
      select distinct currency from pay join p on p.id=pay.product_id where p.matches
    ), chosen as (
      select currency from units order by currency=$4 desc,currency limit 1
    ), ranked as (
      select p.id,p.status,row_number() over(partition by case when $5 then status end
        order by case status when 'ACTIVE' then 0 when 'DRAFT' then 1 else 2 end,is_default desc,name_en,p.id) pos
      from p where matches
    ), leaders as (
      select product_id id,revenue,row_number() over(order by revenue desc,product_id) pos
      from pay join p on p.id=pay.product_id where matches and pay.currency=(select currency from chosen)
    ), windowed as (
      select id,pos,1 section from ranked where (pos-1)/$6::int =
        case when not $5 then $7::int when status='ACTIVE' then $8::int when status='DRAFT' then $9::int else $10::int end - 1
      union all select id,pos,2 from leaders where $5 and (pos-1)/24=$11::int-1
      union all select id,1,3 from p where id=$12
    ), buyer_keys as materialized (
      select distinct c.product_id,coalesce(c.organization_id,c.household_id,c.buyer_contact_id) buyer_id,
        case when c.buyer_contact_id is not null then 'CONTACT' when c.household_id is null then 'ORGANIZATION' else 'HOUSEHOLD' end buyer_type
      from visible_contracts c where c.product_id in (select id from windowed)
    ), buyers as (
      select c.product_id,count(distinct (n.buyer_type,n.id)) n from buyer_keys c
      join public.financial_customer_names n on n.workspace_id=$1 and n.id=c.buyer_id and n.buyer_type=c.buyer_type
      group by c.product_id
    ), items as (
      select w.section,w.pos,pr.id,pr.code,pr.name_zh "nameZh",pr.name_en "nameEn",pr.billing_unit billing,
        pr.duration_zh "durationZh",pr.duration_en "durationEn",pr.description_zh_markdown "descriptionZhMarkdown",
        pr.description_en_markdown "descriptionEnMarkdown",pr.active,pr.lifecycle_status "lifecycleStatus",
        pr.is_default "isDefault",pr.updated_at "updatedAt",prices.items prices,coalesce(b.n,0) "purchaserCount",
        (select jsonb_object_agg(currency,jsonb_build_object('revenue',revenue,'customers',customers)) from pay where product_id=pr.id) metrics
      from windowed w join public.products pr on w.id=pr.id left join prices on prices.product_id=w.id left join buyers b on b.product_id=w.id
    )
    select (select count(*)::int from ranked) total,
      (select jsonb_object_agg(status,n) from (select status,count(*) n from p group by status) x) counts,
      (select jsonb_object_agg(status,n) from (select status,count(*) n from ranked group by status) x) filtered,
      (select sum(pay.customers)::int from prices join pay on pay.product_id=prices.product_id and pay.currency=prices.items#>>'{0,currency}') customers,
      array(select distinct item->>'currency' from prices cross join jsonb_array_elements(items) item order by 1) currencies,
      array(select currency from units order by 1) units,(select currency from chosen) unit,
      (select max(revenue) from leaders) maximum,(select count(*)::int from leaders) ranked,
      (select jsonb_agg(i order by i.section,i.pos) from items i) records`;

export const buyersSql=`with matched as (
        select c.id,c.contract_number,c.status,c.currency,c.contract_value,c.relationship_level,n.id buyer,n.buyer_type,n.name_zh,n.name_en
        from public.contracts c join public.products p on p.id=c.product_id and p.workspace_id=c.workspace_id and p.archived_at is null
        join public.financial_customer_names n on n.workspace_id=c.workspace_id and n.id=coalesce(c.organization_id,c.household_id,c.buyer_contact_id)
          and n.buyer_type=case when c.buyer_contact_id is not null then 'CONTACT' when c.household_id is null then 'ORGANIZATION' else 'HOUSEHOLD' end
        where c.product_id=$1 and c.workspace_id=$2
      ), slice as (
        select *,count(*) over()::int total from matched order by name_en,contract_number,id limit 12 offset $3
      )
      select s.total,s.id "contractId",s.contract_number "contractNumber",s.status "contractStatus",
        s.buyer "organizationId",s.buyer_type "buyerType",s.name_zh "nameZh",s.name_en "nameEn",
        s.currency,s.contract_value "contractValue",s.relationship_level "relationshipLevel",
        coalesce((select sum(greatest(x.amount-coalesce(x.refunded_amount,0),0)) from public.payments x
           where x.contract_id=s.id and x.workspace_id=$2 and x.status='CONFIRMED' and (x.product_id=$1 or x.product_id is null)),0) "confirmedSpend"
      from slice s order by s.name_en,s.contract_number,s.id`;
