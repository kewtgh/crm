-- V1 remains authoritative until the explicit switch transaction locks both versions.
alter table public.operating_plans drop constraint operating_plans_previous_id_key,
 add column pending_switch boolean not null default false;
create unique index operating_successor on public.operating_plans(previous_id) where status<>'CANCELLED';
alter table public.operating_items add column responsible uuid,
 add foreign key(workspace_id,responsible) references public.workspace_memberships(workspace_id,user_id);
alter table public.operating_events add column observation jsonb;
-- Keep restricted links out of the generally readable event row.
create table public.operating_links(
 workspace_id uuid not null,plan_id uuid not null,revision int not null,
 template_id uuid,instance_id uuid,improvement_id uuid,
 primary key(plan_id,revision),foreign key(plan_id,revision) references public.operating_events(plan_id,revision),
 foreign key(workspace_id,plan_id) references public.operating_plans(workspace_id,id),
 foreign key(workspace_id,template_id) references public.workflow_templates(workspace_id,id),
 foreign key(workspace_id,instance_id,template_id) references public.workflow_instances(workspace_id,id,template_id) on delete cascade,
 foreign key(improvement_id) references public.product_improvements(id) on delete cascade,
 check(num_nonnulls(template_id,improvement_id)=1 and (instance_id is null or template_id is not null))
);
alter table public.operating_links enable row level security;
revoke all on public.operating_links from public,crm_app,crm_system,crm_worker;
grant select on public.operating_links to crm_app;
create policy links on public.operating_links for select to crm_app using(
 workspace_id=public.current_workspace_id() and exists(select from public.operating_plans p where p.id=plan_id)
 and ((exists(select from public.workflow_templates t where t.id=template_id)
 and (instance_id is null or exists(select from public.workflow_instances w join public.student_enrollments e on e.id=w.enrollment_id
 join public.operating_plans p on p.id=operating_links.plan_id where w.id=instance_id and e.archived_at is null and (p.cohort_id is null or e.cohort_id=p.cohort_id))))
 or (public.improvement_state(improvement_id)='LIVE' and exists(select from public.product_improvements x where x.id=improvement_id and x.status in ('APPROVED','IMPLEMENTING','VERIFY','COMPLETED')))));

-- Preserve the installed command, including its session, receipt and decision checks.
do $patch$
declare src text:=pg_get_functiondef('public.operating_commit(jsonb,uuid)'::regprocedure); changed text;
begin
 changed:=replace(src,$old$prior public.mutation_receipts;$old$,$new$before_plan public.operating_plans;pending boolean:=false;
 delegate uuid:=(cmd->>'responsible')::uuid;tpl uuid:=(cmd->>'template')::uuid;inst uuid:=(cmd->>'instance')::uuid;imp uuid:=(cmd->>'improvement')::uuid;
 prior public.mutation_receipts;$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$select * into prior from public.mutation_receipts$old$,$new$if delegate is not null and (op<>'add' or public.improvement_manager() is not true or public.can_assign_crm_task(delegate) is not true) then raise exception 'OPS_DENIED';end if;
 if imp is not null and (op<>'review' or not exists(select from public.product_improvements x where x.workspace_id=ws and x.id=imp and x.product_id=prod
  and x.status in ('APPROVED','IMPLEMENTING','VERIFY','COMPLETED') and public.improvement_state(x.id)='LIVE' for share)) then raise exception 'OPS_DENIED';end if;
 if inst is not null then
  select w.template_id into tpl from public.workflow_instances w join public.student_enrollments e on e.id=w.enrollment_id
   join public.product_cohorts c on c.id=e.cohort_id where w.workspace_id=ws and w.id=inst and public.workflow_instance_access(to_jsonb(w),false)
   and w.status<>'CANCELLED' and e.archived_at is null and c.archived_at is null and c.product_id=prod and (h is null or h=c.id) for share;
  if not found or cmd ? 'template' then raise exception 'OPS_DENIED';end if;
 end if;
 if tpl is not null and (op<>'workflow' or not exists(select from public.workflow_templates t where t.workspace_id=ws and t.id=tpl and t.product_id=prod
   and public.workflow_template_access(to_jsonb(t),false) and (inst is not null or t.status='ACTIVE') for share)) then raise exception 'OPS_DENIED';end if;
 select * into prior from public.mutation_receipts$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$op='start' and coalesce$old$,$new$op in ('start','switch') and coalesce$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$'submit','approve','start'$old$,$new$'submit','approve','start','switch'$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$update public.operating_plans set status='CANCELLED',revision=revision+1 where id=p.id;$old$,$new$if p.pending_switch or exists(select from public.operating_plans where previous_id=p.id and status<>'CANCELLED') then raise exception 'OPS_LOCKED';end if;
   pending:=p.status<>'DRAFT';
   if not pending then
   update public.operating_plans set status='CANCELLED',revision=revision+1 where id=p.id;$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$'replace',reason);$old$,$new$'replace',reason);end if;$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$spec_id,previous_id,owner_id,title$old$,$new$spec_id,previous_id,pending_switch,owner_id,title$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$values(ws,prod,h,spec,p.id,actor$old$,$new$values(ws,prod,h,spec,p.id,pending,actor$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$unit,quantity)
    values(ws,p.id$old$,$new$unit,quantity,responsible)
    values(ws,p.id$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$::numeric) returning id into item;$old$,$new$::numeric,delegate) returning id into item;$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$elsif op='start' and p.status='PREPARING' then$old$,$new$elsif op='workflow' and tpl is not null and p.status in ('PREPARING','IN_OPERATION') and not p.pending_switch then
   if exists(select from public.operating_links where plan_id=p.id and template_id=tpl and instance_id is not distinct from inst) then raise exception 'OPS_CONFLICT';end if;
  elsif op='switch' and p.owner_id=actor and p.pending_switch and p.status='PREPARING' then
   select * into before_plan from public.operating_plans where id=p.previous_id and workspace_id=ws and product_id=prod and owner_id=actor and status in ('PREPARING','IN_OPERATION') for update;
   if not found or before_plan.revision is distinct from (cmd->>'priorRevision')::int then raise exception 'OPS_CONFLICT';end if;
   update public.operating_plans set status='CANCELLED',revision=revision+1 where id=before_plan.id;
   insert into public.operating_events(workspace_id,plan_id,revision,actor,action,reason)
    values(ws,before_plan.id,before_plan.revision+1,actor,'replace',reason);
   update public.operating_plans set pending_switch=false where id=p.id;
  elsif op='start' and p.status='PREPARING' and not p.pending_switch then$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$if op='link' then insert into public.operating_tasks$old$,$new$if tpl is not null or imp is not null then insert into public.operating_links values(ws,p.id,p.revision,tpl,inst,imp);end if;
 if op='review' then
  update public.operating_events set observation=(select jsonb_build_object('basis','OPS_CHECKS_1','from',p.starts,'to',p.ends,
   'required',count(*) filter(where x.required),'passed',count(*) filter(where x.required and v.state='PASS'),
   'resources',count(*) filter(where x.unit is not null),'confirmed',count(*) filter(where x.unit is not null and v.confirmed is not null))
   from public.operating_items x left join lateral (select state,confirmed from public.operating_events z where z.item_id=x.id and action='verify' order by revision desc limit 1) v on true
   where x.plan_id=p.id) where plan_id=p.id and revision=p.revision;
 end if;
 if op='link' then insert into public.operating_tasks$new$);
 if changed=src then raise exception 'Unexpected operating_commit(jsonb,uuid) body'; end if;
 src:=changed;
 execute src;
end $patch$;
