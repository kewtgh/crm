-- A single commercial package is one line. No reads of today's list prices or changes to old versions.
create function public.quote_package_line(product uuid, units int, gross numeric, deduction numeric, currency_code text)
returns jsonb language sql immutable strict set search_path=pg_catalog as $$
 select jsonb_build_array(jsonb_build_object('productId',product,'quantity',units,'optional',false,
   'subtotal',gross::text,'discount',deduction::text,'amount',(gross-deduction)::text,'currency',currency_code))
$$;
revoke all on function public.quote_package_line(uuid,int,numeric,numeric,text) from public;
create function public.capture_package_line() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare q public.quotes;
begin
 if new.bundle_id is null and new.version=1 and new.line_items='[]' then
  select * into strict q from public.quotes where workspace_id=new.workspace_id and id=new.quote_id;
  if q.product_id is not null then
   new.line_items:=public.quote_package_line(q.product_id,1,new.subtotal,new.discount_amount,q.currency);
  end if;
 end if;
 return new;
end $$;
revoke all on function public.capture_package_line() from public;
create trigger capture_package_line before insert on public.quote_versions for each row execute function public.capture_package_line();

-- Keep line 0 for the single-product specification context. Revenue references LINE_1 in the snapshot.
do $$
declare src text; patched text;
begin
 src:=pg_get_functiondef('public.spec_commit(jsonb,uuid)'::regprocedure);
 patched:=replace(src,'jsonb_array_length(coalesce(v.line_items,''[]''))=0',
 $clause$(jsonb_array_length(v.line_items)=0 or (jsonb_array_length(v.line_items)=1
    and v.line_items->0->>'productId' is not distinct from q.product_id::text and v.line_items->0->>'optional'='false'))$clause$);
 if patched=src then raise exception 'SPEC_CONTRACT_CHANGED';end if;
 execute patched;
end $$;

create function public.direct_spec_open(target uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select from public.contracts c
 where c.workspace_id=public.current_workspace_id() and c.id=target and c.archived_at is null
 and c.quote_id is null and c.signed_at is null and c.status='DRAFT'
 and public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST')
 and public.can_access_owned_record(c.workspace_id,'CONTRACT',c.id,c.owner_id,true)
 and (c.buyer_contact_id is null or public.contact_record_access(c.buyer_contact_id,true))
 and not exists(select from public.contract_documents where contract_id=c.id)
 and not exists(select from public.generated_contract_documents where source_kind='CUSTOMER_CONTRACT' and source_id=c.id)
 and not exists(select from public.uploaded_contract_documents where source_kind='CUSTOMER_CONTRACT' and source_id=c.id)
 and not exists(select from public.contract_versions where contract_id=c.id and commercial_accepted_at is not null))
$$;
revoke all on function public.direct_spec_open(uuid) from public,crm_worker,crm_system;
grant execute on function public.direct_spec_open(uuid) to crm_app;

create function public.revise_commercial_quote(cmd jsonb,sid uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 ws uuid:=public.current_workspace_id();actor uuid:=app_auth.current_user_id();q public.quotes;v public.quote_versions;
 req text:='quote-edit-'||(cmd->>'requestKey')::uuid;result jsonb;prior public.mutation_receipts;
 sig text:=encode(sha256(convert_to(cmd::text,'UTF8')),'hex');
 gross numeric:=(cmd->>'subtotal')::numeric;deduct numeric:=(cmd->>'discount')::numeric;units int:=(cmd->>'quantity')::int;
 base_total numeric;ceiling numeric;lines jsonb;target uuid;
begin
 if public.ai_active_session(ws,sid) is not true or public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST')
   or req is null or current_setting('app.aal',true) is distinct from 'aal2' then raise exception 'QUOTE_DENIED';end if;
 perform public.lock_commercial_relations(ws);
 select * into q from public.quotes where workspace_id=ws and id=(cmd->>'id')::uuid and archived_at is null for update;
 if not found or public.can_access_owned_record(ws,'QUOTE',q.id,q.owner_id,true) is not true
 or public.customer_subject_access(case when q.buyer_contact_id is not null then 'CONTACT' when q.household_id is null then 'ORGANIZATION' else 'HOUSEHOLD' end,
 coalesce(q.buyer_contact_id,q.household_id,q.organization_id),true) is not true then raise exception 'QUOTE_DENIED';end if;
 perform pg_advisory_xact_lock(hashtextextended(req,0));
 select * into prior from public.mutation_receipts where workspace_id=ws and request_key=req;
 if found then
  if prior.operation<>'QUOTE_EDIT' or prior.created_by is distinct from actor or prior.result->>'hash' is distinct from sig then raise exception 'QUOTE_CONFLICT';end if;
  return (prior.result-'hash')||'{"replayed":true}'::jsonb;
 end if;
 if q.status not in ('DRAFT','REJECTED') or q.valid_until<current_date or q.revision is distinct from (cmd->>'revision')::int
   or exists(select from public.contracts where quote_id=q.id)
   or exists(select from public.approval_requests where id=q.discount_approval_id and status='PENDING') then raise exception 'QUOTE_CONFLICT';end if;
 select * into strict v from public.quote_versions where workspace_id=ws and quote_id=q.id and version=q.current_version;
 if (cmd->>'subtotal' ~ '^[0-9]{1,12}([.][0-9]{1,2})?$' and cmd->>'discount' ~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
   and gross>=deduct and units between 1 and 99999 and length(btrim(cmd->>'reason')) between 1 and 500
   and length(cmd->>'zh')<=2000 and length(cmd->>'en')<=2000 and v.base_currency is not null) is not true then raise exception 'QUOTE_INVALID';end if;
 if v.bundle_id is null then
  if not exists(select from public.products where id=q.product_id and workspace_id=ws and active and archived_at is null)
    or exists(select from public.quote_versions where quote_id=q.id and bundle_id is not null) then raise exception 'QUOTE_INVALID';end if;
  lines:=public.quote_package_line(q.product_id,units,gross,deduct,q.currency);
 else
  if units<>1 or not exists(select from public.product_bundles where id=v.bundle_id and version=v.bundle_version
    and workspace_id=ws and active and effective_to is null) then raise exception 'QUOTE_INVALID';end if;
  select min(discount_ceiling) into ceiling from public.product_bundle_items where bundle_id=v.bundle_id and not optional;
  if deduct*100>gross*coalesce(ceiling,0) then raise exception 'QUOTE_INVALID';end if;
  lines:=v.line_items;
 end if;
 if v.base_currency=q.currency and v.exchange_rate_snapshot_id is null then base_total:=gross-deduct;
 else
  select round((gross-deduct)/r.rate,2) into strict base_total from public.exchange_rate_snapshots r
    where id=v.exchange_rate_snapshot_id and workspace_id=ws and r.base_currency=v.base_currency and r.quote_currency=q.currency and r.rate>0;
 end if;
 insert into public.quote_versions(workspace_id,quote_id,version,subtotal,discount_amount,terms_zh,terms_en,change_note,created_by,
    line_items,bundle_id,bundle_version,exchange_rate_snapshot_id,base_currency,base_total_amount)
 values(ws,q.id,v.version+1,gross,deduct,trim(cmd->>'zh'),trim(cmd->>'en'),trim(cmd->>'reason'),actor,
    lines,v.bundle_id,v.bundle_version,v.exchange_rate_snapshot_id,v.base_currency,base_total) returning id into target;
 update public.quotes set current_version=v.version+1,status='DRAFT',discount_approval_id=null,updated_at=clock_timestamp() where id=q.id;
 result:=jsonb_build_object('id',q.id,'version',v.version+1,'hash',sig);
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by) values(ws,req,'QUOTE_EDIT',result,actor);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
 values(ws,actor,'QUOTE_REVISED','QUOTE',q.id,jsonb_build_object('previous',v.id,'current',target));
 return result-'hash';
end $$;
revoke all on function public.revise_commercial_quote(jsonb,uuid) from public,crm_system,crm_worker;
grant execute on function public.revise_commercial_quote(jsonb,uuid) to crm_app;

create function public.quote_transition_check() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare v public.quote_versions;
begin
 if old.product_id is distinct from new.product_id and exists(select from public.quote_versions
  where quote_id=old.id and version=old.current_version and jsonb_array_length(line_items)>0) then raise exception 'QUOTE_PRODUCT_LOCKED';end if;
 if old.status='DRAFT' and new.status in ('APPROVED','PENDING_DISCOUNT_APPROVAL') and new.current_version>1 then
  select * into strict v from public.quote_versions where quote_id=new.id and version=new.current_version;
  if exists(select from public.spec_references r join public.quote_versions prev on prev.id=r.quote_version_id
    where prev.quote_id=new.id and prev.version=old.current_version-1 and not exists(select from public.spec_references curr
      where curr.quote_version_id=v.id and curr.product_id=r.product_id and curr.line=r.line))
    or exists(select from public.product_specs s where s.product_id=new.product_id and s.status='PUBLISHED' and v.bundle_id is null
      and not exists(select from public.spec_references r where r.quote_version_id=v.id and r.spec_id=s.id))
   then raise exception 'QUOTE_SPEC_REQUIRED';end if;
 end if;
 return new;
end $$;
revoke all on function public.quote_transition_check() from public;
create trigger quote_transition_check before update of product_id,status on public.quotes for each row execute function public.quote_transition_check();

create function public.independent_discount() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if new.decided_by is null or new.decided_by=new.requester_id or exists(select from public.quotes q join public.quote_versions v
   on v.quote_id=q.id and v.version=q.current_version where q.discount_approval_id=new.id and v.created_by=new.decided_by)
 then raise exception 'QUOTE_INDEPENDENT_APPROVAL_REQUIRED';end if;
 return new;
end $$;
revoke all on function public.independent_discount() from public;
create trigger independent_discount before update of status on public.approval_requests for each row
 when(old.status='PENDING' and new.request_type='QUOTE_DISCOUNT' and new.status='APPROVED') execute function public.independent_discount();
