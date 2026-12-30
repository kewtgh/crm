-- Only the approved subject's personal enrollment references. No ledger access policy.
create function public.commission_privacy_references(job_id uuid,token uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare ws uuid; subject uuid; reviewer uuid; result jsonb;
begin
 select j.workspace_id,c.id,x.reviewed_by into ws,subject,reviewer
 from public.generated_jobs j
 join public.privacy_requests r on r.id=j.privacy_request_id and r.workspace_id=j.workspace_id
 join public.privacy_executions x on x.generated_job_id=j.id and x.workspace_id=j.workspace_id and x.request_id=r.id
 join public.contacts c on c.id=r.requester_contact_id and c.workspace_id=j.workspace_id
 join public.crm_tasks t on t.id=r.execution_task_id and t.workspace_id=r.workspace_id and t.related_id=r.id
 where j.id=job_id and j.job_type='PRIVACY_EXPORT' and j.status='PROCESSING'
   and j.lease_token=token and j.lease_expires_at>clock_timestamp()
   and j.parameters->>'contactId'=c.id::text and j.parameters->>'privacyRequestId'=r.id::text
   and r.request_type='EXPORT' and r.identity_status='VERIFIED' and r.status='EXECUTING'
   and x.status in ('QUEUED','PROCESSING') and x.request_type='EXPORT' and x.requested_by=j.created_by
   and x.executed_by=x.reviewed_by and x.reviewed_by=r.assigned_to
   and t.related_type='PRIVACY_REQUEST' and t.status='DONE' and t.completed_at is not null
   and t.owner_id=x.reviewed_by and t.created_by<>x.reviewed_by
   and public.contact_identity_is_live(c)
 for share of j,r,x,c,t;
 if not found then raise exception 'privacy_scope_invalid'; end if;

 select coalesce(jsonb_agg(jsonb_build_object('enrollment_id',e.id,'entry_type',a.entry_type)
        order by e.id,a.entry_type),'[]') into result
 from public.students s
 join public.student_enrollments e on e.workspace_id=ws and e.student_id=s.id and e.archived_at is null
 join public.commission_accruals a on a.workspace_id=ws and a.enrollment_id=e.id
 where s.workspace_id=ws and s.person_id=subject and public.student_identity_is_live(s)
   and (a.contract_id is null or
     (exists(select from public.contract_enrollment_links l where l.workspace_id=ws
       and l.contract_id=a.contract_id and l.status='ACTIVE' and l.enrollment_id=e.id)
      and not exists(select from public.contract_enrollment_links l where l.workspace_id=ws
       and l.contract_id=a.contract_id and l.status='ACTIVE' and l.enrollment_id<>e.id)))
   and (a.entry_type='EARNED' or exists(select from public.commission_accruals original
     where original.workspace_id=ws and original.id=a.reverses_accrual_id and original.entry_type='EARNED'
       and original.enrollment_id=e.id and original.contract_id is not distinct from a.contract_id));
 if not exists(select from public.generated_jobs where id=job_id and lease_expires_at>clock_timestamp())
 then raise exception 'privacy_scope_invalid';end if;
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
 values(ws,reviewer,'PRIVACY_COMMISSION_REFERENCES','GENERATED_JOB',job_id,'{"reader":"crm_worker"}');
 return result;
end $$;
revoke all on function public.commission_privacy_references(uuid,uuid) from public,crm_app,crm_system;
grant execute on function public.commission_privacy_references(uuid,uuid) to crm_worker;
