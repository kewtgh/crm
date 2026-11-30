set search_path=public,app_auth,extensions;

alter table public.leads
  add column buyer_contact_id uuid,
  add constraint leads_workspace_buyer_contact_fk foreign key (workspace_id,buyer_contact_id) references public.contacts(workspace_id,id),
  drop constraint leads_subject_type_check,
  drop constraint leads_check,
  add constraint leads_subject_check check (
    num_nonnulls(organization_id,household_id,buyer_contact_id)=1 and (
      (subject_type='SCHOOL' and organization_id is not null and pipeline_key='SCHOOL_DEFAULT')
      or (subject_type='HOUSEHOLD' and household_id is not null and pipeline_key='HOUSEHOLD_DEFAULT')
      or (subject_type='CONTACT' and buyer_contact_id is not null and pipeline_key='CONTACT_DEFAULT')
    )
  );
alter table public.opportunities
  add column buyer_contact_id uuid,
  add constraint opportunities_workspace_buyer_contact_fk foreign key (workspace_id,buyer_contact_id) references public.contacts(workspace_id,id),
  drop constraint opportunities_subject_check,
  add constraint opportunities_subject_check check (
    num_nonnulls(organization_id,household_id,buyer_contact_id)=1 and (
      (subject_type='SCHOOL' and organization_id is not null and pipeline_key='SCHOOL_DEFAULT')
      or (subject_type='HOUSEHOLD' and household_id is not null and pipeline_key='HOUSEHOLD_DEFAULT')
      or (subject_type='CONTACT' and buyer_contact_id is not null and pipeline_key='CONTACT_DEFAULT')
    )
  );
create index leads_buyer_contact_idx on public.leads(workspace_id,buyer_contact_id) where buyer_contact_id is not null;
create index opportunities_buyer_contact_idx on public.opportunities(workspace_id,buyer_contact_id) where buyer_contact_id is not null;

create function public.active_contact_subject_access(subject uuid,edit boolean) returns boolean
language sql stable security definer set search_path=public,app_auth as $$
  select public.customer_subject_access('CONTACT',subject,edit) and exists (
    select 1 from public.contacts c where c.id=subject and c.workspace_id=public.current_workspace_id()
      and coalesce(c.do_not_contact_reason,'') not like 'PRIVACY_DELETION:%'
  );
$$;
revoke all on function public.active_contact_subject_access(uuid,boolean) from public,crm_system,crm_worker;
grant execute on function public.active_contact_subject_access(uuid,boolean) to crm_app;

alter policy opportunity_visible_subject on public.opportunities using (
  exists (select 1 from public.organizations o where o.id=opportunities.organization_id and o.workspace_id=opportunities.workspace_id and o.archived_at is null)
  or exists (select 1 from public.households h where h.id=opportunities.household_id and h.workspace_id=opportunities.workspace_id and h.archived_at is null)
  or (buyer_contact_id is not null and public.active_contact_subject_access(buyer_contact_id,false))
);
create policy lead_conversion_subject_scope on public.lead_conversions as restrictive for select to crm_app using (
  exists (select 1 from public.leads l where l.workspace_id=lead_conversions.workspace_id and l.id=lead_conversions.lead_id)
  and exists (select 1 from public.opportunities o where o.workspace_id=lead_conversions.workspace_id and o.id=lead_conversions.opportunity_id)
);

create function public.guard_individual_opportunity() returns trigger
language plpgsql security definer set search_path=public,app_auth as $$
begin
  if tg_op='UPDATE' then
    if new.buyer_contact_id is distinct from old.buyer_contact_id
      or (old.buyer_contact_id is not null and new.workspace_id is distinct from old.workspace_id)
      then raise exception 'opportunity_buyer_immutable'; end if;
  elsif new.buyer_contact_id is not null and (
    not public.active_contact_subject_access(new.buyer_contact_id,true)
    or not exists (select 1 from public.contacts c where c.workspace_id=new.workspace_id and c.id=new.buyer_contact_id
      and public.contact_actor_access(c.workspace_id,c.id,c.owner_id,new.owner_id,true))
  ) then raise exception 'opportunity_buyer_not_accessible';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_individual_opportunity() from public,crm_app,crm_system,crm_worker;
create trigger individual_opportunity_buyer before insert or update of buyer_contact_id,workspace_id on public.opportunities
  for each row execute function public.guard_individual_opportunity();

-- The quote link shares the opportunity's individual purchaser on every creation path.
create function public.guard_individual_quote_link() returns trigger
language plpgsql security definer set search_path=public,app_auth as $$
begin
  if new.opportunity_id is not null and exists (
    select 1 from public.opportunities o where o.workspace_id=new.workspace_id and o.id=new.opportunity_id
      and (o.buyer_contact_id is not null or new.buyer_contact_id is not null)
      and (o.buyer_contact_id is distinct from new.buyer_contact_id or o.archived_at is not null
        or not public.can_access_owned_record(o.workspace_id,'OPPORTUNITY',o.id,o.owner_id,false))
  ) then raise exception 'quote_opportunity_invalid'; end if;
  return new;
end;
$$;
revoke all on function public.guard_individual_quote_link() from public,crm_app,crm_system,crm_worker;
create trigger individual_quote_link before insert or update of opportunity_id,buyer_contact_id on public.quotes
  for each row execute function public.guard_individual_quote_link();

CREATE OR REPLACE FUNCTION public.can_access_owned_record(target_workspace uuid, target_type text, target_id uuid, target_owner uuid, needs_edit boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
  select (case when target_type='CONTACT' then public.contact_owner_access(target_workspace,target_id,target_owner,needs_edit) else public.is_workspace_member(target_workspace) and (
    public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR')
    or target_owner = app_auth.current_user_id()
    or exists (
      select 1
      from public.sales_team_members manager
      join public.sales_team_members report on report.manager_member_id = manager.id
      where manager.workspace_id = target_workspace
        and manager.auth_user_id = app_auth.current_user_id()
        and manager.active and report.active
        and report.auth_user_id = target_owner
    )
    or exists (
      select 1 from public.record_collaborators c
      where c.workspace_id = target_workspace
        and c.resource_type = target_type
        and c.resource_id = target_id
        and c.user_id = app_auth.current_user_id()
        and (not needs_edit or c.access_level = 'EDIT')
    )
   ) end) and case
 when target_type='OPPORTUNITY' then not exists (
   select 1 from public.opportunities o where o.id=target_id and o.workspace_id=target_workspace
     and o.buyer_contact_id is not null and (o.archived_at is not null
       or not public.active_contact_subject_access(o.buyer_contact_id,needs_edit))
 )
 when target_type='QUOTE' then not exists(select 1 from public.quotes q where q.id=target_id and q.workspace_id=target_workspace and q.buyer_contact_id is not null and not public.contact_record_access(q.buyer_contact_id,false))
 when target_type='CONTRACT' then not exists(select 1 from public.contracts c where c.id=target_id and c.workspace_id=target_workspace and c.buyer_contact_id is not null and not public.contact_record_access(c.buyer_contact_id,false))
 else true end;
$function$;

CREATE OR REPLACE FUNCTION public.lead_record_access_before114(record jsonb, edit boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_auth'
AS $function$
 select coalesce(app_auth.current_user_id() is not null and record->>'workspace_id'=public.current_workspace_id()::text
 and public.is_workspace_member(public.current_workspace_id())
 and public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST','SALES_SUPPORT')
 and (not edit or public.current_crm_role()<>'SALES_SUPPORT')
 and case record->>'subject_type'
   when 'SCHOOL' then public.customer_subject_access('ORGANIZATION',(record->>'organization_id')::uuid,false)
   when 'HOUSEHOLD' then public.customer_subject_access('HOUSEHOLD',(record->>'household_id')::uuid,false)
   when 'CONTACT' then public.active_contact_subject_access((record->>'buyer_contact_id')::uuid,edit)
   else false end
 and (not edit and record->>'pool_visibility'='WORKSPACE_PUBLIC'
 or public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR')
 or (record->>'owner_id')::uuid=app_auth.current_user_id()
 or (public.current_crm_role()='SALES_MANAGER' and public.can_assign_crm_task((record->>'owner_id')::uuid))),false) $function$;

CREATE OR REPLACE FUNCTION public.save_lead(record_id uuid, expected_revision integer, data jsonb, p_request_key text)
 RETURNS leads
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
declare ws uuid:=public.current_workspace_id();actor uuid:=app_auth.current_user_id();previous public.leads;result public.leads;r public.mutation_receipts;candidate public.leads;fingerprint text;
begin
 if actor is null or record_id is null or jsonb_typeof(data) is distinct from 'object' or length(coalesce(p_request_key,'')) not between 8 and 120
 or exists(select 1 from jsonb_object_keys(data) k where k not in ('subject_type','organization_id','household_id','buyer_contact_id','name_zh','name_en','source','qualification_score','qualification_note','status','pool_visibility','next_action')) then raise exception 'lead_input_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('lead-request:'||ws::text||p_request_key,0));
 select * into previous from public.leads where workspace_id=ws and id=record_id for update;
 candidate:=jsonb_populate_record(previous,data||jsonb_build_object('id',record_id,'workspace_id',ws));
 if previous.id is null then
 candidate.owner_id:=actor;candidate.pool_visibility:=coalesce(candidate.pool_visibility,'PRIVATE');
 candidate.status:=coalesce(candidate.status,case when candidate.qualification_score>=60 then 'QUALIFIED' else 'QUALIFYING' end);
 candidate.pipeline_key:=case candidate.subject_type when 'SCHOOL' then 'SCHOOL_DEFAULT' when 'HOUSEHOLD' then 'HOUSEHOLD_DEFAULT' when 'CONTACT' then 'CONTACT_DEFAULT' end;
 candidate.created_by:=actor;candidate.revision:=1;candidate.created_at:=clock_timestamp();candidate.updated_at:=clock_timestamp();candidate.source_detail:='';candidate.next_action:=coalesce(candidate.next_action,'');candidate.qualification_note:=coalesce(candidate.qualification_note,'');
 if candidate.pool_visibility='WORKSPACE_PUBLIC' then
 if candidate.subject_type='CONTACT' then raise exception 'lead_visibility_forbidden';end if;
 if public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER') then raise exception 'lead_visibility_forbidden';end if;candidate.owner_id:=null;end if;
 else
 if (candidate.subject_type,candidate.organization_id,candidate.household_id,candidate.buyer_contact_id)
  is distinct from (previous.subject_type,previous.organization_id,previous.household_id,previous.buyer_contact_id) then raise exception 'lead_subject_immutable';end if;
 if candidate.pool_visibility<>previous.pool_visibility then raise exception 'lead_assignment_required';end if;
 if candidate.status='CONVERTED' and previous.status<>'CONVERTED' then raise exception 'lead_conversion_required';end if;
 if previous.status='CONVERTED' and candidate.status<>previous.status then raise exception 'lead_conversion_immutable';end if;
 candidate.revision:=previous.revision+1;candidate.updated_at:=clock_timestamp();end if;
 if not public.lead_record_access(to_jsonb(candidate),true) then
 -- Manager creating an unassigned public lead still needs explicit subject access.
 if previous.id is not null or candidate.pool_visibility<>'WORKSPACE_PUBLIC' or public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER')
 or not public.customer_subject_access('ORGANIZATION',candidate.organization_id,false) then raise exception 'lead_forbidden';end if;end if;
 if length(candidate.name_zh)>160 or length(candidate.name_en)>160 or length(candidate.source)>80 or length(candidate.qualification_note)>1000 then raise exception 'lead_input_invalid';end if;
 fingerprint:=encode(digest(jsonb_build_object('id',record_id,'revision',expected_revision,'data',data)::text,'sha256'),'hex');
 select * into r from public.mutation_receipts where workspace_id=ws and request_key=p_request_key;
 if found then if r.operation<>'LEAD_SAVE' or r.created_by is distinct from actor or r.result->>'request_hash' is distinct from fingerprint then raise exception 'lead_request_conflict';end if;return jsonb_populate_record(null::public.leads,r.result->'item');end if;
 if previous.id is null then
 if expected_revision is not null then raise exception 'lead_not_found';end if;
 if candidate.status='CONVERTED' then raise exception 'lead_conversion_required';end if;
 insert into public.leads select (candidate).* returning * into result;
 else
 if expected_revision is null or previous.revision<>expected_revision then raise exception 'lead_version_conflict';end if;
 update public.leads set name_zh=candidate.name_zh,name_en=candidate.name_en,source=candidate.source,qualification_score=candidate.qualification_score,
 qualification_note=candidate.qualification_note,status=candidate.status,next_action=candidate.next_action,revision=candidate.revision,updated_at=candidate.updated_at where id=record_id returning * into result;end if;
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data) values(ws,actor,case when previous.id is null then 'LEAD_CREATED' else 'LEAD_UPDATED' end,'LEAD',record_id,jsonb_build_object('revision',result.revision,'status',result.status,'visibility',result.pool_visibility));
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by) values(ws,p_request_key,'LEAD_SAVE',jsonb_build_object('request_hash',fingerprint,'item',to_jsonb(result)),actor);return result;
end $function$;

CREATE OR REPLACE FUNCTION public.manage_lead_assignment(target_lead uuid, expected_revision integer, operation text, target_owner uuid, reason text, p_request_key text)
 RETURNS leads
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
declare ws uuid:=public.current_workspace_id();actor uuid:=app_auth.current_user_id();l public.leads;result public.leads;r public.mutation_receipts;fingerprint text;new_owner uuid;manager boolean;
begin
 if actor is null or public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST') then raise exception 'lead_forbidden';end if;
 if operation is null or operation not in ('CLAIM','RELEASE','REASSIGN','VISIBILITY_PUBLIC','VISIBILITY_PRIVATE') or expected_revision is null or expected_revision<1
 or length(coalesce(p_request_key,'')) not between 8 and 120 then raise exception 'lead_input_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('lead-request:'||ws::text||p_request_key,0));
 select * into l from public.leads where workspace_id=ws and id=target_lead for update;
 if not found or not public.lead_record_access(to_jsonb(l),false) then raise exception 'lead_forbidden';end if;
 manager:=public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER')
 and (l.owner_id is null or public.can_assign_crm_task(l.owner_id));
 fingerprint:=encode(digest(jsonb_build_object('id',target_lead,'revision',expected_revision,'operation',operation,'owner',target_owner,'reason',reason)::text,'sha256'),'hex');
 select * into r from public.mutation_receipts where workspace_id=ws and request_key=p_request_key;
 if found then
 if r.operation<>'LEAD_ASSIGNMENT' or r.created_by is distinct from actor or r.result->>'request_hash' is distinct from fingerprint then raise exception 'lead_request_conflict';end if;
 return jsonb_populate_record(null::public.leads,r.result->'item');end if;
 if operation='CLAIM' then
 if l.pool_visibility<>'WORKSPACE_PUBLIC' or l.subject_type<>'SCHOOL' or l.status not in ('NEW','QUALIFYING','QUALIFIED') then raise exception 'lead_not_available';end if;
 if l.owner_id is not null then raise exception 'lead_already_claimed';end if;new_owner:=actor;
 elsif operation='RELEASE' then
 if l.pool_visibility<>'WORKSPACE_PUBLIC' or l.owner_id is null or l.status not in ('NEW','QUALIFYING','QUALIFIED') then raise exception 'lead_not_available';end if;
 if l.owner_id<>actor and not manager then raise exception 'lead_forbidden';end if;
 if length(trim(coalesce(reason,''))) not between 1 and 1000 then raise exception 'lead_reason_required';end if;new_owner:=null;
 elsif operation='REASSIGN' then
 if not manager or target_owner is null or not public.can_assign_crm_task(target_owner)
 or not exists(select 1 from public.workspace_memberships where workspace_id=ws and user_id=target_owner and status='ACTIVE' and upper(role) in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST')) then raise exception 'lead_owner_forbidden';end if;
 if target_owner is not distinct from l.owner_id then raise exception 'lead_already_assigned';end if;
 if length(trim(coalesce(reason,''))) not between 1 and 1000 then raise exception 'lead_reason_required';end if;
 if l.buyer_contact_id is not null and not exists (select 1 from public.contacts c
   where c.workspace_id=ws and c.id=l.buyer_contact_id and c.archived_at is null
     and public.contact_actor_access(c.workspace_id,c.id,c.owner_id,target_owner,true))
   then raise exception 'opportunity_buyer_not_accessible';end if;
 -- Assignment reuses the existing team scope and does not grant account access.
 new_owner:=target_owner;
 else
 if not manager or l.subject_type<>'SCHOOL' then raise exception 'lead_forbidden';end if;new_owner:=l.owner_id;
 end if;
 if l.revision<>expected_revision then raise exception 'lead_version_conflict';end if;
 update public.leads set owner_id=new_owner,pool_visibility=case operation when 'VISIBILITY_PUBLIC' then 'WORKSPACE_PUBLIC' when 'VISIBILITY_PRIVATE' then 'PRIVATE' else pool_visibility end,
 revision=revision+1,updated_at=clock_timestamp() where id=l.id returning * into result;
 if operation in ('CLAIM','RELEASE','REASSIGN') then
 insert into public.lead_assignment_history(workspace_id,lead_id,event_type,from_owner_id,to_owner_id,reason,changed_by,lead_revision)
 values(ws,l.id,case operation when 'CLAIM' then 'CLAIMED' when 'RELEASE' then 'RELEASED' else 'REASSIGNED' end,l.owner_id,new_owner,reason,actor,result.revision);end if;
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data) values(ws,actor,
 case operation when 'CLAIM' then 'LEAD_CLAIMED' when 'RELEASE' then 'LEAD_RELEASED' when 'REASSIGN' then 'LEAD_REASSIGNED' else 'LEAD_POOL_VISIBILITY_CHANGED' end,
 'LEAD',l.id,jsonb_build_object('fromOwnerId',l.owner_id,'toOwnerId',new_owner,'visibility',result.pool_visibility,'revision',result.revision));
 if operation in ('CLAIM','RELEASE') then perform public.dispatch_automation_event(ws,case operation when 'CLAIM' then 'LEAD_CLAIMED' else 'LEAD_RELEASED' end,
 'lead:'||l.id||':assignment:'||result.revision,jsonb_build_object('workspaceId',ws,'leadId',l.id,'organizationId',l.organization_id,'ownerId',new_owner,'relatedType','LEAD','relatedId',l.id),coalesce(new_owner,actor));end if;
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by) values(ws,p_request_key,'LEAD_ASSIGNMENT',jsonb_build_object('request_hash',fingerprint,'item',to_jsonb(result)),actor);
 return result;
end $function$;

CREATE OR REPLACE FUNCTION public.convert_lead_to_opportunity(target_lead uuid, title_zh text, title_en text, amount numeric, currency text, p_idempotency_key text, next_product uuid DEFAULT NULL::uuid, next_cohort uuid DEFAULT NULL::uuid, next_owner uuid DEFAULT NULL::uuid)
 RETURNS opportunities
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
declare lead public.leads; result public.opportunities; existing_id uuid; fingerprint text; conversion_record public.lead_conversions;
begin
  if public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST') then
    raise exception 'lead_forbidden';
  end if;
  if nullif(trim(p_idempotency_key),'') is null then raise exception 'lead_idempotency_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('lead-convert:'||public.current_workspace_id()||p_idempotency_key,0));
  select * into lead from public.leads where id=target_lead and workspace_id=public.current_workspace_id() for update;
  if not found or not public.lead_record_access(to_jsonb(lead),true) then raise exception 'lead_forbidden';end if;
  fingerprint:=encode(digest(jsonb_build_object('id',target_lead,'titleZh',title_zh,'titleEn',title_en,'amount',amount,'currency',currency,'product',next_product,'cohort',next_cohort,'owner',next_owner)::text,'sha256'),'hex');
  select * into conversion_record from public.lead_conversions where workspace_id=public.current_workspace_id() and idempotency_key=trim(p_idempotency_key);
  if found then
    if conversion_record.lead_id<>lead.id or conversion_record.converted_by<>app_auth.current_user_id() or (conversion_record.request_hash is not null and conversion_record.request_hash<>fingerprint) then raise exception 'lead_request_conflict';end if;
    select * into result from public.opportunities where id=conversion_record.opportunity_id and workspace_id=lead.workspace_id;
    if not found or (result.buyer_contact_id is not null
      and not public.can_access_owned_record(result.workspace_id,'OPPORTUNITY',result.id,result.owner_id,false))
      then raise exception 'lead_forbidden';end if;
    return result;
  end if;
  if coalesce(next_owner,lead.owner_id) is null or not public.can_assign_crm_task(coalesce(next_owner,lead.owner_id)) then raise exception 'lead_owner_forbidden';end if;
  if next_product is not null and not exists(select 1 from public.products where workspace_id=lead.workspace_id and id=next_product) then raise exception 'lead_product_invalid';end if;
  if next_cohort is not null and not exists(select 1 from public.product_cohorts where workspace_id=lead.workspace_id and id=next_cohort and product_id=next_product) then raise exception 'lead_product_invalid';end if;
  if lead.status<>'QUALIFIED' then raise exception 'lead_not_convertible'; end if;
  insert into public.opportunities(
    workspace_id,organization_id,household_id,buyer_contact_id,subject_type,pipeline_key,
    title_zh,title_en,amount,currency,owner_id,created_by,product_id,cohort_id,
    expected_close_date,next_action_zh,next_action_en
  ) values(
    lead.workspace_id,lead.organization_id,lead.household_id,lead.buyer_contact_id,lead.subject_type,lead.pipeline_key,
    trim(title_zh),trim(title_en),amount,upper(currency),coalesce(next_owner,lead.owner_id),app_auth.current_user_id(),next_product,next_cohort,
    current_date+30,'联系线索主体确认需求与下一步','Contact the lead subject to confirm needs and next steps'
  ) returning * into result;
  insert into public.lead_conversions(
    workspace_id,lead_id,opportunity_id,evidence,idempotency_key,request_hash
  ) values(
    lead.workspace_id,lead.id,result.id,
    jsonb_build_object(
      'score',lead.qualification_score,'source',lead.source,
      'subjectType',lead.subject_type,'pipeline',lead.pipeline_key
    ),
    trim(p_idempotency_key),fingerprint
  );
  update public.leads set status='CONVERTED',converted_at=now(),updated_at=now(),revision=revision+1
  where id=lead.id;
  insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data) values(lead.workspace_id,app_auth.current_user_id(),'LEAD_CONVERTED','LEAD',lead.id,jsonb_build_object('opportunityId',result.id,'productId',next_product,'cohortId',next_cohort));
  return result;
end;
$function$;

create or replace view public.lead_pool_records with (security_invoker=true) as
SELECT l.id,
    l.workspace_id,
    l.subject_type,
    l.organization_id,
    l.household_id,
    l.name_zh,
    l.name_en,
    l.source,
    l.source_detail,
    l.status,
    l.qualification_score,
    l.qualification_note,
    l.pipeline_key,
    l.owner_id,
    l.converted_at,
    l.created_by,
    l.created_at,
    l.updated_at,
    l.pool_visibility,
    l.revision,
    l.next_action,
    COALESCE(o.name_zh, h.name_zh, buyer.name_zh, l.name_zh) AS subject_name_zh,
    COALESCE(o.name_en, h.name_en, buyer.name_en, l.name_en) AS subject_name_en,
    o.city,
    p.school_type,
    p.commercial_tier,
    p.partnership_potential_score,
    ( SELECT count(*) AS count
           FROM organization_contact_intelligence_records c
          WHERE c.organization_id = l.organization_id AND c.key_contact_status = 'KEY'::text) AS key_contact_count,
    ( SELECT max(a.occurred_at) AS max
           FROM crm_activities a
          WHERE (a.organization_id = l.organization_id OR a.contact_id = l.buyer_contact_id)
            AND (a.contact_id IS NULL OR customer_subject_access('CONTACT'::text, a.contact_id, false))) AS latest_activity_at,
    lead_record_access(to_jsonb(l.*), true) AS can_edit,
    (current_crm_role() = ANY (ARRAY['SUPER_ADMIN'::text, 'ADMIN'::text, 'SALES_DIRECTOR'::text, 'SALES_MANAGER'::text])) AND (l.owner_id IS NULL OR can_assign_crm_task(l.owner_id)) AS can_assign,
    l.owner_id = app_auth.current_user_id() AS is_mine,
    l.buyer_contact_id,
    conversion.opportunity_id AS converted_opportunity_id
   FROM leads l
     LEFT JOIN organizations o ON o.id = l.organization_id
     LEFT JOIN households h ON h.id = l.household_id
     LEFT JOIN contacts buyer ON buyer.workspace_id = l.workspace_id AND buyer.id = l.buyer_contact_id
     LEFT JOIN lead_conversions conversion ON conversion.workspace_id = l.workspace_id AND conversion.lead_id = l.id
     LEFT JOIN organization_business_profiles p ON p.id = l.organization_id
  WHERE l.archived_at IS NULL;;

CREATE OR REPLACE FUNCTION public.audit_row_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
declare ws uuid;entity text;before_row jsonb;after_row jsonb;
begin
 if current_setting('app.import_v2',true)='1' and tg_table_name in ('import_batches','import_rows') then return coalesce(new,old);end if;
 before_row:=case when tg_op='INSERT' then null else to_jsonb(old) end;after_row:=case when tg_op='DELETE' then null else to_jsonb(new) end;
 ws:=coalesce((after_row->>'workspace_id')::uuid,(before_row->>'workspace_id')::uuid,public.current_workspace_id());
 entity:=coalesce(after_row->>'id',before_row->>'id',after_row->>'user_id',before_row->>'user_id');
 if entity is null then raise exception 'audit_entity_identity_missing for %',tg_table_name;end if;
 if current_setting('app.import_v2',true)='1' then
  before_row:=case when before_row is null then null else jsonb_build_object('id',entity,'workspace_id',ws) end;
  after_row:=case when after_row is null then null else jsonb_build_object('id',entity,'workspace_id',ws) end;
 else
  if tg_table_name='contacts' then before_row:=before_row-'email'-'phone'-'notes_markdown';after_row:=after_row-'email'-'phone'-'notes_markdown';end if;
  -- The workspace audit log has broader readers than private Contact records.
  if tg_table_name in ('leads','opportunities') and coalesce(after_row->>'buyer_contact_id',before_row->>'buyer_contact_id') is not null then
    before_row:=case when before_row is null then null else jsonb_strip_nulls(jsonb_build_object(
      'id',entity,'workspace_id',ws,'revision',before_row->'revision','status',before_row->'status','stage',before_row->'stage')) end;
    after_row:=case when after_row is null then null else jsonb_strip_nulls(jsonb_build_object(
      'id',entity,'workspace_id',ws,'revision',after_row->'revision','status',after_row->'status','stage',after_row->'stage')) end;
  end if;
  if tg_table_name='payments' then before_row:=before_row-'reference';after_row:=after_row-'reference';end if;
 end if;
 insert into public.audit_events(workspace_id,actor_id,entity_type,entity_id,action,before_data,after_data,request_id)
 values(ws,app_auth.current_user_id(),tg_table_name,entity,tg_op,before_row,after_row,txid_current()::text);
 return coalesce(new,old);
end $function$;

create or replace function public.contact_export_allowed_rows(target_job uuid,target_ids uuid[])
returns table(id uuid) language sql stable security definer set search_path=public,app_auth,extensions as $$
 select row_id from public.generated_jobs job cross join unnest(target_ids) row_id
 where job.id=target_job and job.workspace_id=public.current_workspace_id()
 and job.job_type in ('CRM_EXPORT','MARKETING_CONTACT_EXPORT') and cardinality(target_ids)<=1000
 and exists(select 1 from public.workspace_memberships wm where wm.workspace_id=job.workspace_id and wm.user_id=job.created_by and wm.status='ACTIVE')
 and case when job.job_type='MARKETING_CONTACT_EXPORT' or job.parameters->>'resource'='people' then
   exists(select 1 from public.contacts c where c.id=row_id and c.workspace_id=job.workspace_id and public.contact_actor_access(c.workspace_id,c.id,c.owner_id,job.created_by,false))
 when job.parameters->>'resource'='students' then
   exists(select 1 from public.students st join public.contacts c on c.id=st.person_id where st.id=row_id and st.workspace_id=job.workspace_id and public.contact_actor_access(c.workspace_id,c.id,c.owner_id,job.created_by,false))
 when job.parameters->>'resource'='tasks' then
   exists(select 1 from public.crm_tasks t where t.id=row_id and t.workspace_id=job.workspace_id and (t.related_type<>'CONTACT' or t.related_id is null or exists(select 1 from public.contacts c where c.id=t.related_id and public.contact_actor_access(c.workspace_id,c.id,c.owner_id,job.created_by,false))))
 when job.parameters->>'resource'='sales' then
   exists(select 1 from public.opportunities o where o.id=row_id and o.workspace_id=job.workspace_id and (o.primary_contact_id is null or exists(select 1 from public.contacts c where c.id=o.primary_contact_id and public.contact_actor_access(c.workspace_id,c.id,c.owner_id,job.created_by,false)))
     and (o.buyer_contact_id is null or (o.archived_at is null and exists(select 1 from public.contacts c
       where c.workspace_id=o.workspace_id and c.id=o.buyer_contact_id and c.archived_at is null
         and coalesce(c.do_not_contact_reason,'') not like 'PRIVACY_DELETION:%'
         and public.contact_actor_access(c.workspace_id,c.id,c.owner_id,job.created_by,false)))))
 when job.parameters->>'resource'='leads' then
   exists(select 1 from public.leads l where l.id=row_id and l.workspace_id=job.workspace_id
     and (l.buyer_contact_id is null or (l.archived_at is null and exists(select 1 from public.contacts c
       where c.workspace_id=l.workspace_id and c.id=l.buyer_contact_id and c.archived_at is null
         and coalesce(c.do_not_contact_reason,'') not like 'PRIVACY_DELETION:%'
         and public.contact_actor_access(c.workspace_id,c.id,c.owner_id,job.created_by,false)))))
 else false end;
$$;
