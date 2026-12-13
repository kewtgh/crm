-- Migration 149 restricted the legacy appointment references. Keep directory
-- reads under invoker RLS and select only the columns used for cleanup.
create or replace function public.list_deletable_business_records(kind text,search_query text,page_number integer,page_size integer) returns jsonb
language plpgsql stable security invoker set search_path=public,app_auth as $$
declare table_name text:=public.deletion_resource_table(kind);result jsonb;
 projection text:=case when kind='APPOINTMENT'
   then 'id,workspace_id,title_zh,title_en,owner_id,status,updated_at' else '*' end;
begin
 if table_name is null then raise exception 'deletion_resource_invalid';end if;
 execute format($q$with visible as (select to_jsonb(x) r from
   (select %s from public.%I where workspace_id=public.current_workspace_id() and archived_at is null) x),matched as
 (select r,public.business_record_cleanup_label($4,r) label from visible),filtered as
 (select * from matched where coalesce($1,'')='' or strpos(lower(label),lower($1))>0 or strpos(r->>'id',$1)>0),paged as
 (select * from filtered order by r->>'updated_at' desc nulls last,r->>'id' limit $2 offset $3)
 select jsonb_build_object('total',(select count(*) from filtered),'items',coalesce(jsonb_agg(jsonb_build_object('id',r->>'id','label',label,'status',r->>'status','revision',(r->>'revision')::integer,'updatedAt',r->>'updated_at','canDelete',public.business_record_delete_access($4,r),'blockedReason',public.business_record_delete_block($4,r))),'[]'::jsonb)) from paged$q$,projection,table_name)
 into result using left(search_query,100),least(greatest(page_size,1),50),(greatest(page_number,1)-1)*least(greatest(page_size,1),50),kind;
 return result;
end $$;
