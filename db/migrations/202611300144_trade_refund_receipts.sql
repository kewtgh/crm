create or replace function public.request_refund(
  target_payment uuid,
  refund_amount numeric,
  refund_reason text,
  request_key text default null
) returns public.refunds
language plpgsql security definer set search_path=public,app_auth,extensions
as $$
declare
  p public.payments;
  d public.cash_applications;
  r public.refunds;
  a public.approval_requests;
  b jsonb;
  result jsonb;
  payload jsonb:=jsonb_build_object('payment',target_payment,'amount',refund_amount::text,'reason',refund_reason);
begin
  select * into p from public.payments where workspace_id=public.current_workspace_id() and id=target_payment;
  if p.purpose is distinct from 'CUSTODY_RECEIPT' then
    perform public.cash_finance_lock();
    if request_key is null then
      return public.request_refund_before_r5e(target_payment,refund_amount,refund_reason);
    end if;

    -- Check the current authority before returning a previously accepted request.
    if app_auth.current_user_id() is null
      or coalesce(public.current_crm_role(),'') not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST')
      or not exists (
        select 1 from public.contracts c
        where c.id=p.contract_id and c.workspace_id=p.workspace_id
          and public.can_access_owned_record(c.workspace_id,'CONTRACT',c.id,c.owner_id,true)
      )
    then raise exception 'refund_not_authorized'; end if;

    result:=public.commission_receipt(request_key,'TRADE_REFUND_REQUEST',payload);
    if result is not null then
      select * into strict r from public.refunds
        where id=(result->>'id')::uuid and payment_id=p.id and workspace_id=p.workspace_id;
      return r;
    end if;
    r:=public.request_refund_before_r5e(target_payment,refund_amount,refund_reason);
    perform public.commission_finish(request_key,'TRADE_REFUND_REQUEST',payload,jsonb_build_object('id',r.id));
    return r;
  end if;

  perform public.cash_require(p.reporting_entity_id);
  if nullif(trim(request_key),'') is null then raise exception 'cash_request_key_required';end if;
  result:=public.commission_receipt(request_key,'CUSTODY_REFUND_REQUEST',payload);if result is not null then select * into r from public.refunds where id=(result->>'id')::uuid;return r;end if;
  b:=public.cash_source_basis(p.id);
  select * into d from public.cash_applications where source_payment_id=p.id and entry_kind='DECLARE_CUSTODY';
  if not public.cash_contract_access(d.terms_contract_id,true) or refund_amount is null or refund_amount<=0 or refund_amount<>round(refund_amount,2) or nullif(trim(refund_reason),'') is null then raise exception 'cash_refund_invalid';end if;
  if refund_amount>(b->>'available')::numeric then raise exception 'cash_refund_reserved_or_applied';end if;
  insert into public.refunds(workspace_id,refund_number,payment_id,amount,reason,requested_by) values(p.workspace_id,'RF-'||gen_random_uuid(),p.id,refund_amount,trim(refund_reason),app_auth.current_user_id()) returning * into r;
  insert into public.approval_requests(workspace_id,request_number,request_type,business_object_type,business_object_id,requester_id,reason,expires_at,request_payload) values(p.workspace_id,'CASH-'||gen_random_uuid(),'REFUND','REFUND',r.id::text,app_auth.current_user_id(),refund_reason,now()+interval '7 days',jsonb_build_object('cash_entity',p.reporting_entity_id,'payment',p.id,'amount',r.amount::text)) returning * into a;
  insert into public.approval_actions(approval_request_id,actor_id,action) values(a.id,app_auth.current_user_id(),'SUBMITTED');
  update public.refunds set approval_request_id=a.id where id=r.id returning * into r;
  perform public.revenue_audit('CUSTODY_REFUND_REQUEST',r.id,jsonb_build_object('payment',p.id,'amount',r.amount::text));
  perform public.commission_finish(request_key,'CUSTODY_REFUND_REQUEST',payload,jsonb_build_object('id',r.id));
  return r;
end;
$$;
