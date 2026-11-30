set search_path=public,app_auth,extensions;

-- Preserve the original receipt and contract as the financial facts. This link has its own read scope.
create table public.trade_payment_payers (
  workspace_id uuid not null,
  payment_id uuid not null,
  payer_contact_id uuid,
  payer_organization_id uuid,
  primary key (workspace_id,payment_id),
  foreign key (workspace_id,payment_id) references public.payments(workspace_id,id),
  foreign key (workspace_id,payer_contact_id) references public.contacts(workspace_id,id),
  foreign key (workspace_id,payer_organization_id) references public.organizations(workspace_id,id),
  check (num_nonnulls(payer_contact_id,payer_organization_id)=1)
);
create index trade_payment_payers_contact_idx on public.trade_payment_payers(workspace_id,payer_contact_id) where payer_contact_id is not null;
create index trade_payment_payers_organization_idx on public.trade_payment_payers(workspace_id,payer_organization_id) where payer_organization_id is not null;
alter table public.trade_payment_payers enable row level security;
revoke all on public.trade_payment_payers from public,crm_app,crm_worker,crm_system;
grant select on public.trade_payment_payers to crm_app,crm_worker;
create policy trade_payment_payer_read on public.trade_payment_payers for select to crm_app using (
  exists (select 1 from public.finance_customer_payments p
    where p.workspace_id=trade_payment_payers.workspace_id and p.id=trade_payment_payers.payment_id)
  and (
    exists (select 1 from public.contacts c where c.workspace_id=trade_payment_payers.workspace_id
      and c.id=trade_payment_payers.payer_contact_id and c.archived_at is null)
    or exists (select 1 from public.organizations o where o.workspace_id=trade_payment_payers.workspace_id
      and o.id=trade_payment_payers.payer_organization_id and o.archived_at is null)
  )
);
create policy trade_payment_payer_privacy_worker on public.trade_payment_payers for select to crm_worker using (true);

create view public.trade_payment_payer_names with (security_invoker=true) as
select p.workspace_id,p.payment_id,n.name_zh,n.name_en,n.buyer_type as payer_type
from public.trade_payment_payers p
join public.financial_customer_names n on n.workspace_id=p.workspace_id
  and ((n.buyer_type='CONTACT' and n.id=p.payer_contact_id) or (n.buyer_type='ORGANIZATION' and n.id=p.payer_organization_id));
revoke all on public.trade_payment_payer_names from public;
grant select on public.trade_payment_payer_names to crm_app;

create function public.record_trade_payment(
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
      and c.archived_at is null and (c.buyer_contact_id is null or public.contact_record_access(c.buyer_contact_id,false)))
    then raise exception 'payment_not_authorized'; end if;
  if payment_amount is null or payment_amount<>round(payment_amount,2) then raise exception 'payment_invalid'; end if;
  if num_nonnulls(payer_contact,payer_organization)>1
    or (payer_contact is not null and not public.active_contact_subject_access(payer_contact,false))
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
revoke all on function public.record_trade_payment(uuid,uuid,numeric,text,text,timestamptz,text,uuid,uuid) from public,crm_system,crm_worker;
grant execute on function public.record_trade_payment(uuid,uuid,numeric,text,text,timestamptz,text,uuid,uuid) to crm_app;
