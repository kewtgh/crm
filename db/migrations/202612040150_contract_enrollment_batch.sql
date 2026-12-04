set search_path=public,app_auth,extensions;

-- The existing link command owns eligibility, locking and per-item evidence.
create function public.link_contract_enrollments_batch(target_contract uuid,p_items jsonb,p_request_key text)
returns jsonb language plpgsql security definer set search_path=public,app_auth,extensions as $$
declare ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id();
 item record; canonical jsonb; count_ids integer; count_enrollments integer;
 receipt public.mutation_receipts; fingerprint text; result jsonb:='[]';
begin
 if actor is null or not public.is_workspace_member(ws) then raise exception 'commercial_link_forbidden';end if;
 if p_request_key is null or p_request_key<>trim(p_request_key) or length(p_request_key) not between 8 and 160
   or jsonb_typeof(p_items) is distinct from 'array' then raise exception 'commercial_input_invalid';end if;
 if jsonb_array_length(p_items) not between 1 and 20 then raise exception 'commercial_input_invalid';end if;
 select count(distinct x.id),count(distinct x."enrollmentId"),
   jsonb_agg(jsonb_build_object('id',x.id,'enrollmentId',x."enrollmentId") order by x."enrollmentId")
 into count_ids,count_enrollments,canonical
 from jsonb_to_recordset(p_items) x(id uuid,"enrollmentId" uuid);
 if count_ids<>jsonb_array_length(p_items) or count_enrollments<>count_ids then raise exception 'commercial_input_invalid';end if;
 perform public.lock_commercial_relations(ws);
 perform pg_advisory_xact_lock(hashtextextended(ws::text||':'||p_request_key,0));
 if exists (select 1 from jsonb_to_recordset(canonical) x("enrollmentId" uuid)
   where not public.contract_enrollment_access(target_contract,x."enrollmentId",true)) then raise exception 'commercial_link_forbidden';end if;
 fingerprint:=encode(digest(jsonb_build_array(actor,target_contract,canonical)::text,'sha256'),'hex');
 select * into receipt from public.mutation_receipts where workspace_id=ws and request_key=p_request_key;
 if found then
   if receipt.operation<>'CONTRACT_ENROLLMENT_BATCH_LINK' or receipt.created_by<>actor or receipt.result->>'fingerprint' is distinct from fingerprint
     then raise exception 'commercial_request_conflict';end if;
   return receipt.result->'items';
 end if;
 for item in select * from jsonb_to_recordset(canonical) x(id uuid,"enrollmentId" uuid) loop
   result:=result||jsonb_build_array(to_jsonb(public.link_contract_enrollment(item.id,target_contract,item."enrollmentId",
     'batch-link:'||encode(digest(jsonb_build_array(ws,actor,p_request_key,item.id)::text,'sha256'),'hex'))));
 end loop;
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by)
 values(ws,p_request_key,'CONTRACT_ENROLLMENT_BATCH_LINK',jsonb_build_object('fingerprint',fingerprint,'items',result),actor);
 return result;
exception when invalid_text_representation then raise exception 'commercial_input_invalid';
end $$;
revoke all on function public.link_contract_enrollments_batch(uuid,jsonb,text) from public,crm_worker,crm_system;
grant execute on function public.link_contract_enrollments_batch(uuid,jsonb,text) to crm_app;
