-- One stable catalog identity, independent release history. Sections have stable keys across revisions.
create table public.product_specs(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null,product_id uuid not null,
 version int not null check(version>0),revision int not null default 1,previous_id uuid,
 status text not null default 'DRAFT' check(status in ('DRAFT','IN_REVIEW','APPROVED','PUBLISHED','SUPERSEDED','RETIRED','CANCELLED')),
 title text not null check(length(trim(title)) between 1 and 120),brief jsonb not null check(jsonb_typeof(brief)='object'),
 author uuid not null references app_auth.accounts,created_at timestamptz not null default now(),
 published_at timestamptz,publisher uuid references app_auth.accounts,
 unique(workspace_id,product_id,id),unique(workspace_id,product_id,version),
 foreign key(workspace_id,product_id) references public.products(workspace_id,id),
 foreign key(workspace_id,product_id,previous_id) references public.product_specs(workspace_id,product_id,id)
);
create unique index spec_current on public.product_specs(workspace_id,product_id) where status='PUBLISHED';
create unique index spec_preparation on public.product_specs(workspace_id,product_id) where status in ('DRAFT','IN_REVIEW','APPROVED');
create table public.spec_sections(
 workspace_id uuid not null,product_id uuid not null,spec_id uuid not null,id uuid not null,
 kind text not null check(kind in ('stage','module','deliverable','standard')),position int not null check(position between 1 and 80),
 title text not null check(length(trim(title)) between 1 and 120),parent_id uuid,
 properties jsonb not null check(jsonb_typeof(properties)='object'),
 primary key(spec_id,id),unique(spec_id,position),
 foreign key(workspace_id,product_id,spec_id) references public.product_specs(workspace_id,product_id,id),
 foreign key(spec_id,parent_id) references public.spec_sections(spec_id,id)
);
create table public.spec_events(
 workspace_id uuid not null,product_id uuid not null,spec_id uuid not null,revision int not null,
 actor uuid not null references app_auth.accounts,action text not null,reason text,recorded timestamptz not null default now(),
 primary key(spec_id,revision),foreign key(workspace_id,product_id,spec_id) references public.product_specs(workspace_id,product_id,id)
);
create table public.spec_references(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null,product_id uuid not null,spec_id uuid not null,
 quote_version_id uuid references public.quote_versions,contract_id uuid unique references public.contracts,cohort_id uuid,
 line int not null default 0 check(line>=0),scope_note text not null check(length(trim(scope_note)) between 1 and 300),
 actor uuid not null references app_auth.accounts,recorded timestamptz not null default clock_timestamp(),
 subject_revision text not null,check(num_nonnulls(quote_version_id,contract_id,cohort_id)=1),
 unique(quote_version_id,line),unique(cohort_id,subject_revision),
 foreign key(workspace_id,cohort_id) references public.product_cohorts(workspace_id,id),
 foreign key(workspace_id,product_id,spec_id) references public.product_specs(workspace_id,product_id,id)
);
create index cohort_spec_history on public.spec_references(cohort_id,recorded desc);
do $$declare t text;begin
 foreach t in array array['product_specs','spec_sections','spec_events','spec_references'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,crm_app,crm_worker,crm_system',t);
  execute format('grant select on public.%I to crm_app',t);
 end loop;
end $$;
create policy specs on public.product_specs for select to crm_app using(
 workspace_id=(select public.current_workspace_id()) and exists(select from public.products p where p.id=product_id and p.archived_at is null)
 and (published_at is not null or (select public.improvement_manager())));
create policy sections on public.spec_sections for select to crm_app using(exists(select from public.product_specs s where s.id=spec_id));
create policy events on public.spec_events for select to crm_app using((select public.improvement_manager()) and exists(select from public.product_specs s where s.id=spec_id));
create policy assigned on public.spec_references for select to crm_app using(workspace_id=(select public.current_workspace_id()) and (
 exists(select from public.quote_versions v where v.id=quote_version_id)
 or exists(select from public.contracts c where c.id=spec_references.contract_id or c.source_quote_version_id=spec_references.quote_version_id)
 or exists(select from public.product_cohorts h where h.id=spec_references.cohort_id)));

-- Lock commercial identity only when an explicit reference already exists.
create function public.guard_spec_identity() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if tg_table_name='quotes' then
  if exists(select from public.spec_references r join public.quote_versions v on v.id=r.quote_version_id where v.quote_id=old.id and v.version=old.current_version) then raise exception 'SPEC_LOCKED';end if;
 elsif tg_table_name='contracts' then
  if exists(select from public.spec_references where contract_id=old.id or quote_version_id=old.source_quote_version_id) then raise exception 'SPEC_LOCKED';end if;
 elsif exists(select from public.spec_references where cohort_id=old.id) then raise exception 'SPEC_LOCKED';
 end if;
 return new;
end $$;
revoke all on function public.guard_spec_identity() from public,crm_app,crm_system,crm_worker;
do $$declare t text;begin
 foreach t in array array['quotes','contracts','product_cohorts'] loop
  execute format('create trigger protect_spec_product before update on public.%I for each row when (old.product_id is distinct from new.product_id) execute function public.guard_spec_identity()',t);
 end loop;
end $$;

create function public.spec_commit(cmd jsonb,session_id uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id(); manager boolean:=public.improvement_manager();
 op text:=cmd->>'op'; subject_kind text:=cmd->>'kind'; product uuid:=(cmd->>'product')::uuid; target uuid:=(cmd->>'id')::uuid;
 subject uuid:=(cmd->>'subject')::uuid; expected int:=(cmd->>'revision')::int; line_no int:=coalesce((cmd->>'line')::int,0);
 req text:='spec-'||(cmd->>'requestKey')::uuid; reason text:=nullif(trim(cmd->>'reason'),'');
 sig text:=encode(sha256(convert_to(cmd::text,'UTF8')),'hex'); prior public.mutation_receipts; result jsonb;
 s public.product_specs; previous public.product_specs; q public.quotes; v public.quote_versions; c public.contracts; h public.product_cohorts;
 stamp text; next_status text; ref uuid; doc jsonb:=cmd->'brief'; parts jsonb:=cmd->'sections';
begin
 if public.ai_active_session(ws,session_id) is not true or op is null or req is null or pg_column_size(cmd)>98304 then raise exception 'SPEC_DENIED';end if;
 if op='bind' then
  perform public.lock_commercial_relations(ws);
  if subject_kind='quote' then
   select * into q from public.quotes where workspace_id=ws and id=subject and archived_at is null for update;
   if not found or public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST')
     or public.can_access_owned_record(ws,'QUOTE',subject,q.owner_id,true) is not true
     or (q.buyer_contact_id is not null and public.contact_record_access(q.buyer_contact_id,true) is not true) then raise exception 'SPEC_DENIED';end if;
   select * into strict v from public.quote_versions where workspace_id=ws and quote_id=subject and version=q.current_version;
   stamp:=q.revision::text||'/'||v.id;
  elsif subject_kind='contract' then
   select * into c from public.contracts where workspace_id=ws and id=subject and archived_at is null for update;
   if not found or public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST')
    or public.can_access_owned_record(ws,'CONTRACT',subject,c.owner_id,true) is not true
    or (c.buyer_contact_id is not null and public.contact_record_access(c.buyer_contact_id,true) is not true) then raise exception 'SPEC_DENIED';end if;
   stamp:=c.updated_at::text;
  elsif subject_kind='cohort' and manager then
   select * into h from public.product_cohorts where workspace_id=ws and id=subject and archived_at is null for update;
   if not found then raise exception 'SPEC_DENIED';end if;
   stamp:=h.revision::text;
  else raise exception 'SPEC_DENIED';end if;
 elsif manager is not true then raise exception 'SPEC_DENIED';end if;
 perform pg_advisory_xact_lock(hashtextextended(req,0));
 perform 1 from public.products where workspace_id=ws and id=product and archived_at is null for update;
 if not found then raise exception 'SPEC_DENIED';end if;
 select * into prior from public.mutation_receipts where workspace_id=ws and request_key=req;
 if found then
  if prior.operation<>'SPEC' or prior.created_by is distinct from actor or prior.result->>'hash' is distinct from sig then raise exception 'SPEC_CONFLICT';end if;
  return (prior.result-'hash')||jsonb_build_object('replayed',true);
 end if;
 if target is not null then
  select * into s from public.product_specs where id=target and workspace_id=ws and product_id=product for update;
  if not found or expected is distinct from s.revision then raise exception 'SPEC_CONFLICT';end if;
 end if;
 if op='bind' then
  if stamp is distinct from cmd->>'stamp' or s.status is distinct from 'PUBLISHED' or reason is null then raise exception 'SPEC_CONFLICT';end if;
  if subject_kind='quote' then
   if q.status<>'DRAFT' or not (case when v.bundle_id is null then line_no=0 and q.product_id is not distinct from product and jsonb_array_length(coalesce(v.line_items,'[]'))=0
     and not exists(select from public.quote_versions where quote_id=q.id and bundle_id is not null)
    else line_no>0 and (v.line_items->(line_no-1)->>'productId') is not distinct from product::text
      and v.line_items->(line_no-1)->>'optional' is not distinct from 'false' end) then raise exception 'SPEC_LOCKED';end if;
  elsif subject_kind='contract' then
   if c.product_id is distinct from product or c.quote_id is not null or c.status<>'DRAFT' or c.signed_at is not null or line_no<>0
     or exists(select from public.contract_documents where contract_id=c.id)
     or exists(select from public.generated_contract_documents where source_kind='CUSTOMER_CONTRACT' and source_id=c.id)
     or exists(select from public.uploaded_contract_documents where source_kind='CUSTOMER_CONTRACT' and source_id=c.id)
     or exists(select from public.contract_versions where contract_id=c.id and commercial_accepted_at is not null)
    then raise exception 'SPEC_LOCKED';end if;
  else
   if h.product_id<>product or line_no<>0 or h.status not in ('DRAFT','RECRUITING') then raise exception 'SPEC_LOCKED';end if;
   update public.product_cohorts set revision=revision+1,updated_at=clock_timestamp() where id=h.id;
  end if;
  insert into public.spec_references(workspace_id,product_id,spec_id,quote_version_id,contract_id,cohort_id,line,scope_note,actor,subject_revision)
    values(ws,product,s.id,v.id,c.id,h.id,line_no,reason,actor,stamp) returning id into ref;
 elsif op='save' then
  if cmd->>'confirmed' is distinct from 'true' or jsonb_typeof(doc) is distinct from 'object' or jsonb_typeof(parts) is distinct from 'array' then raise exception 'SPEC_INVALID';end if;
  if s.id is null then
   select * into previous from public.product_specs where workspace_id=ws and product_id=product and published_at is not null order by version desc limit 1;
   if previous.id is distinct from (cmd->>'previous')::uuid then raise exception 'SPEC_CONFLICT';end if;
   insert into public.product_specs(workspace_id,product_id,version,previous_id,author,title,brief)
    values(ws,product,(select coalesce(max(version),0)+1 from public.product_specs where product_id=product),previous.id,actor,cmd->>'title',doc) returning * into s;
  else
   if s.status<>'DRAFT' or s.author<>actor then raise exception 'SPEC_LOCKED';end if;
   update public.product_specs set title=cmd->>'title',brief=doc,revision=revision+1 where id=s.id returning * into s;
   delete from public.spec_sections where spec_id=s.id;
  end if;
  insert into public.spec_sections(workspace_id,product_id,spec_id,id,kind,position,title,parent_id,properties)
   select ws,product,s.id,(x->>'id')::uuid,x->>'kind',pos,x->>'title',(x->>'parent')::uuid,x->'properties'
   from jsonb_array_elements(parts) with ordinality as t(x,pos);
  if exists(select from public.spec_sections a join public.spec_sections b on b.spec_id=a.spec_id and b.id=a.parent_id
    where a.spec_id=s.id and not ((a.kind='module' and b.kind='stage') or (a.kind='deliverable' and b.kind in ('module','stage')) or (a.kind='standard' and b.kind in ('module','deliverable')))) then raise exception 'SPEC_INVALID';end if;
 else
  if s.id is null or reason is null then raise exception 'SPEC_INVALID';end if;
  if op='submit' and s.status='DRAFT' and actor=s.author then
   if exists(select from unnest(array['change','audience','goal','scope','exclusions','format']) f where nullif(trim(s.brief->>f),'') is null)
    or exists(select from unnest(array['module','deliverable','standard']) k where not exists(select from public.spec_sections sec where spec_id=s.id and sec.kind=k))
    or exists(select from public.spec_sections where spec_id=s.id and (nullif(trim(properties->>'criteria'),'') is null
     or (spec_sections.kind='standard' and properties->>'measure'='QUANTITATIVE' and (properties->>'quantity' is null or nullif(properties->>'unit','') is null))))
    then raise exception 'SPEC_INCOMPLETE';end if;
   next_status:='IN_REVIEW';
  elsif op in ('approve','return') and s.status='IN_REVIEW' and actor<>s.author then next_status:=case when op='approve' then 'APPROVED' else 'DRAFT' end;
  elsif op='publish' and s.status='APPROVED' then
   update public.product_specs set status='SUPERSEDED',revision=revision+1 where workspace_id=ws and product_id=product and status='PUBLISHED' returning * into previous;
   if found then insert into public.spec_events values(ws,product,previous.id,previous.revision,actor,'supersede',null,now());end if;
   next_status:='PUBLISHED';
  elsif op='retire' and s.status='PUBLISHED' then next_status:='RETIRED';
  elsif op='cancel' and s.status in ('DRAFT','APPROVED','IN_REVIEW') then next_status:='CANCELLED';
  else raise exception 'SPEC_LOCKED';end if;
  update public.product_specs set revision=revision+1,status=next_status,
   publisher=case when op='publish' then actor else publisher end,published_at=case when op='publish' then now() else published_at end
   where id=s.id returning * into s;
 end if;
 if op<>'bind' then insert into public.spec_events values(ws,product,s.id,s.revision,actor,op,reason,now());end if;
 result:=jsonb_strip_nulls(jsonb_build_object('id',s.id,'revision',s.revision,'ref',ref,'hash',sig));
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by) values(ws,req,'SPEC',result,actor);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
  values(ws,actor,'SPEC_'||upper(op),'SPEC',s.id,jsonb_build_object('revision',s.revision,'reference',ref));
 return result-'hash';
end $$;
revoke all on function public.spec_commit(jsonb,uuid) from public,crm_worker,crm_system;
grant execute on function public.spec_commit(jsonb,uuid) to crm_app;
