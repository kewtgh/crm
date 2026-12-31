-- Separate staff bulk exports from privacy jobs, ordinary documents and backups.
alter table public.approval_requests add column export_role text;
create function public.check_staff_export() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if new.request_type not in ('CONTRACT_EXPORT','PERFORMANCE_SUMMARY','MARKETING_CONTACT_EXPORT','CRM_EXPORT') then return new;end if;
 if tg_op='INSERT' then
  select role into new.export_role from public.workspace_memberships where workspace_id=new.workspace_id and user_id=new.requester_id and status='ACTIVE';
  if new.export_role is null or new.status<>'PENDING' then raise exception 'approval_not_authorized';end if;
 elsif new.status='APPROVED' and old.status is distinct from new.status then
  if new.requester_id=new.decided_by or new.decided_by is distinct from app_auth.current_user_id()
   or public.approval_actor_can_decide(old.id) is not true or not exists(select from public.workspace_memberships
     where workspace_id=new.workspace_id and user_id=new.requester_id and status='ACTIVE' and role=old.export_role for share)
   then raise exception 'approval_not_authorized';end if;
 end if;
 return new;
end $$;
revoke all on function public.check_staff_export() from public,crm_app,crm_system,crm_worker;
create trigger independent_staff_export before insert or update of status on public.approval_requests for each row execute function public.check_staff_export();

-- Preserve the installed command, including its session, receipt and decision checks.
do $patch$
declare src text:=pg_get_functiondef('public.approval_actor_can_decide(uuid)'::regprocedure); changed text;
begin
 changed:=replace(src,$old$and public.is_workspace_member(a.workspace_id)$old$,$new$and (a.request_type not in ('CONTRACT_EXPORT','PERFORMANCE_SUMMARY','MARKETING_CONTACT_EXPORT','CRM_EXPORT')
    or (a.requester_id<>app_auth.current_user_id() and exists(select from public.workspace_memberships mr
    where mr.workspace_id=a.workspace_id and mr.user_id=a.requester_id and mr.status='ACTIVE' and mr.role=a.export_role)))
  and public.is_workspace_member(a.workspace_id)$new$);
 if changed=src then raise exception 'Unexpected approval_actor_can_decide(uuid) body'; end if;
 src:=changed;
 execute src;
end $patch$;

-- Return a boolean only for the current applicant or the worker holding the current lease.
create function public.staff_export_available(job uuid,token uuid default null) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select from public.generated_jobs j join public.approval_requests a on a.id=j.approval_request_id and a.workspace_id=j.workspace_id
  join public.workspace_memberships m on m.workspace_id=j.workspace_id and m.user_id=j.created_by
  where j.id=job and a.request_type=j.job_type and a.requester_id=j.created_by and a.status='APPROVED'
  and a.execution_status='SUCCEEDED' and a.decided_by<>a.requester_id and m.status='ACTIVE' and m.role=a.export_role
  and (j.job_type<>'CRM_EXPORT' or j.parameters=a.request_payload)
  and (case when token is null then j.workspace_id=public.current_workspace_id() and j.created_by=app_auth.current_user_id()
   else j.status='PROCESSING' and j.lease_token=token and j.lease_expires_at>now() end))
$$;
revoke all on function public.staff_export_available(uuid,uuid) from public,crm_system;
grant execute on function public.staff_export_available(uuid,uuid) to crm_worker,crm_app;
create policy approved_staff_download on public.generated_jobs as restrictive for select to crm_app using(
 job_type not in ('CONTRACT_EXPORT','PERFORMANCE_SUMMARY','MARKETING_CONTACT_EXPORT','CRM_EXPORT')
 or public.staff_export_available(id,null));
