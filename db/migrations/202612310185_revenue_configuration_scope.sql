-- The setup hint is not an entity lookup. No id, name, count or authority roster
-- for a different scope can be recovered from it.
create function public.revenue_configuration_state() returns text
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare ws uuid:=public.revenue_workspace_id();
begin
 if ws is null or not public.is_workspace_member(ws) or public.current_crm_role() not in ('ADMIN','SUPER_ADMIN')
    or current_setting('app.aal',true) is distinct from 'aal2' then raise exception 'ROLE_FORBIDDEN';end if;
 if not exists(select from public.revenue_reporting_profiles where workspace_id=ws) then return 'EMPTY';end if;
 return coalesce((
  select case when p.status='ACTIVE' and p.business_timezone<>w.business_timezone then 'TIMEZONE' else p.status end
  from public.revenue_reporting_profiles p join public.workspaces w on w.id=p.workspace_id
  where p.workspace_id=ws and p.status<>'RETIRED' and
   (public.revenue_has_authority(p.reporting_entity_id,'POLICY_OWNER') or public.revenue_has_authority(p.reporting_entity_id,'POLICY_APPROVER'))
  order by case p.status when 'ACTIVE' then 1 when 'IN_REVIEW' then 2 else 3 end,p.id limit 1
 ),'UNASSIGNED');
end $$;
revoke all on function public.revenue_configuration_state() from public,crm_worker,crm_system;
grant execute on function public.revenue_configuration_state() to crm_app;

-- Match the profile and period read policy. Only initial setup needs a picker.
create or replace function public.revenue_admin_configuration_read() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare ws uuid:=public.revenue_workspace_id();actor uuid:=app_auth.current_user_id();setup text;
begin
 if current_setting('app.aal',true) is distinct from 'aal2' then raise exception 'MFA_REQUIRED';end if;
 if ws is null or not public.is_workspace_member(ws) or public.current_crm_role() not in ('ADMIN','SUPER_ADMIN') then raise exception 'ROLE_FORBIDDEN';end if;
 setup:=public.revenue_configuration_state();
 return (
  with visible as materialized (
   select p.* from public.revenue_reporting_profiles p where p.workspace_id=ws and
    (public.revenue_has_authority(p.reporting_entity_id,'POLICY_OWNER') or public.revenue_has_authority(p.reporting_entity_id,'POLICY_APPROVER'))
  ), staff as materialized (
   select m.user_id,a.username from public.workspace_memberships m join app_auth.accounts a on a.id=m.user_id
   where m.workspace_id=ws and m.role in ('ADMIN','SUPER_ADMIN') and m.status='ACTIVE' and a.status='ACTIVE'
  )
  select jsonb_build_object(
   'setup',setup,'timezone',(select business_timezone from public.workspaces where id=ws),
   'administrators',case when setup='EMPTY' then coalesce((select jsonb_agg(jsonb_build_object('id',user_id,'name',username)
     order by username,user_id) from staff),'[]') else '[]'::jsonb end,
   'profiles',coalesce((select jsonb_agg(jsonb_build_object(
    'reporting_entity_id',p.reporting_entity_id,'legal_name',p.legal_name,'accounting_framework',p.accounting_framework,
    'business_timezone',p.business_timezone,'allowed_currencies',p.allowed_currencies,'revision',p.revision,'status',p.status,
    'cutoff_reference',p.cutoff_reference,'correction_reference',p.correction_reference,'retention_reference',p.retention_reference,
    'can_submit',p.status='DRAFT' and p.created_by=actor and public.revenue_has_authority(p.reporting_entity_id,'POLICY_OWNER'),
    'can_approve',p.status='IN_REVIEW' and p.created_by<>actor and public.revenue_has_authority(p.reporting_entity_id,'POLICY_APPROVER'),
    'duties',coalesce((select jsonb_agg(jsonb_build_object('role',d.authority,'name',s.username,'reference',d.authority_reference)
       order by d.authority,s.username,d.id)
     from public.revenue_authority_assignments d join staff s on s.user_id=d.user_id
     where d.workspace_id=ws and d.reporting_entity_id=p.reporting_entity_id and d.authority in ('POLICY_OWNER','POLICY_APPROVER')
      and d.status='ACTIVE' and d.revoked_at is null and d.effective_from<=now() and (d.effective_to is null or d.effective_to>now())),'[]')
   ) order by p.created_at,p.id) from visible p),'[]'),
   'periods',coalesce((select jsonb_agg(jsonb_build_object('reporting_entity_id',b.reporting_entity_id,'id',b.id,
     'period_key',b.period_key,'start_on',b.start_on,'end_on',b.end_on,'status',b.status) order by b.start_on desc,b.id)
     from public.revenue_accounting_periods b join visible p using(reporting_entity_id) where b.workspace_id=ws),'[]')
  )
 );
end $$;

create or replace function public.revenue_admin_configuration_command(command text,entity uuid,data jsonb,request_key text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,app_auth,extensions as $$
declare ws uuid:=public.revenue_workspace_id();actor uuid:=app_auth.current_user_id();payload jsonb:=jsonb_build_object('command',command,'entity',entity,'data',data);result jsonb;
begin
 if current_setting('app.aal',true) is distinct from 'aal2' then raise exception 'MFA_REQUIRED';end if;
 if ws is null or actor is null then raise exception 'ROLE_FORBIDDEN';end if;
 perform 1 from public.workspace_memberships where workspace_id=ws and user_id=actor and status='ACTIVE' and role in ('ADMIN','SUPER_ADMIN') for share;
 if not found then raise exception 'ROLE_FORBIDDEN';end if;
 if length(coalesce(request_key,'')) not between 8 and 160 or entity is null then raise exception 'INVALID_INPUT';end if;
 perform pg_advisory_xact_lock(hashtextextended('revenue:'||ws::text,0));
 -- Check visibility before replay as well as before querying overlapping periods.
 if (command='PERIOD_CREATE' and not (public.revenue_has_authority(entity,'POLICY_OWNER') or public.revenue_has_authority(entity,'POLICY_APPROVER')))
    or (command='PROFILE_SUBMIT' and not public.revenue_has_authority(entity,'POLICY_OWNER'))
    or (command='PROFILE_APPROVE' and not public.revenue_has_authority(entity,'POLICY_APPROVER')) then
  if command='PERIOD_CREATE' then raise exception 'ROLE_FORBIDDEN';end if;
  raise exception 'revenue_authority_required';
 end if;
 result:=public.commission_receipt(request_key,'REVENUE_ADMIN_CONFIGURATION',payload);
 if result is not null then
  if command='PROFILE_CREATE' and not (public.revenue_has_authority(entity,'POLICY_OWNER') or public.revenue_has_authority(entity,'POLICY_APPROVER'))
    then raise exception 'revenue_authority_required';end if;
  return result;
 end if;
 if command='PROFILE_CREATE' then
  if (select count(*) from public.workspace_memberships m join app_auth.accounts a on a.id=m.user_id
      where m.workspace_id=ws and m.user_id in ((data->>'owner')::uuid,(data->>'approver')::uuid)
      and m.status='ACTIVE' and a.status='ACTIVE' and m.role in ('ADMIN','SUPER_ADMIN'))<>2 then raise exception 'revenue_membership_required';end if;
  result:=public.provision_revenue_profile(entity,(data->>'owner')::uuid,(data->>'approver')::uuid,data->'profile',request_key||':profile');
 elsif command in ('PROFILE_SUBMIT','PROFILE_APPROVE') then
  select to_jsonb(p) into result from public.revenue_reporting_profiles p where workspace_id=ws and reporting_entity_id=entity for update;
  if result is null then raise exception 'revenue_profile_required';end if;
  if command='PROFILE_SUBMIT' then
   result:=public.revenue_foundation_command(entity,'PROFILE_SUBMIT',(result->>'id')::uuid,(data->>'revision')::integer,'{}',request_key||':submit');
  else
   result:=public.decide_revenue_approval((result->>'approval_reference')::uuid,(data->>'revision')::integer,'APPROVED',data->>'reference',request_key||':approve');
  end if;
 elsif command='PERIOD_CREATE' then
  if not exists(select 1 from public.revenue_reporting_profiles where workspace_id=ws and reporting_entity_id=entity and status<>'RETIRED') then raise exception 'revenue_profile_required';end if;
  if nullif(trim(data->>'period_key'),'') is null or length(data->>'period_key')>80 or data->>'start_on' is null or data->>'end_on' is null or (data->>'start_on')::date>(data->>'end_on')::date then raise exception 'revenue_period_invalid';end if;
  if exists(select 1 from public.revenue_accounting_periods where workspace_id=ws and reporting_entity_id=entity and daterange(start_on,end_on,'[]') && daterange((data->>'start_on')::date,(data->>'end_on')::date,'[]')) then raise exception 'revenue_period_overlap';end if;
  insert into public.revenue_accounting_periods(workspace_id,reporting_entity_id,period_key,start_on,end_on,created_by) values(ws,entity,data->>'period_key',(data->>'start_on')::date,(data->>'end_on')::date,actor) returning to_jsonb(revenue_accounting_periods.*) into result;
 else raise exception 'INVALID_INPUT';end if;
 perform public.revenue_audit('REVENUE_ADMIN_CONFIGURATION',(result->>'id')::uuid,jsonb_build_object('command',command,'entity',entity));
 return public.commission_finish(request_key,'REVENUE_ADMIN_CONFIGURATION',payload,result);
end $$;
