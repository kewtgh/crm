-- Objectives default to the plan owner. A named delegate must be assignable in this workspace. Events identify the reviewed ordinal.
alter table public.product_plans
 add column objectives jsonb not null default '[]' check(jsonb_typeof(objectives)='array' and jsonb_array_length(objectives)<=9),
 add column related_id uuid, add column relation_kind text, add column relation_note text,
 add foreign key(workspace_id,related_id) references public.products(workspace_id,id),
 add check(num_nonnulls(related_id,relation_kind,relation_note)=0 or
   (num_nonnulls(related_id,relation_kind,relation_note)=3 and kind='portfolio' and product_id is not null
    and related_id<>product_id and length(trim(relation_note)) between 1 and 600
    and relation_kind in ('PREREQUISITE','NEXT','COMPLEMENT','ALTERNATIVE','HANDOFF')));
alter table public.plan_events add column goal_index smallint;
alter table public.plan_evidence drop constraint plan_evidence_pkey,
 add column position smallint not null default 0 check(position between 0 and 5),
 add primary key(plan_id,position),add unique(plan_id,need_id);

-- Preserve the installed command, including its session, receipt and decision checks.
do $patch$
declare src text:=pg_get_functiondef('public.plan_commit(jsonb,uuid)'::regprocedure); changed text;
begin
 changed:=replace(src,$old$evidence public.plan_evidence;$old$,$new$extra jsonb; ordinal int:=0; evidence public.plan_evidence;$new$);
 if changed=src then raise exception 'Unexpected plan_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$if project is not null then$old$,$new$if cmd ? 'related' and not exists(select from public.products where workspace_id=ws and id=(cmd->>'related')::uuid and archived_at is null for share) then raise exception 'PLAN_DENIED';end if;
  if cmd ? 'objectives' and (k<>'strategy' or p.goal is null or exists(
   select from jsonb_array_elements(cmd->'objectives') g where
    length(trim(coalesce(g->>'goal',''))) not between 1 and 600 or length(trim(coalesce(g->>'method',''))) not between 1 and 600
    or (g->>'starts')::date is null or (g->>'ends')::date is null or (g->>'starts')::date>(g->>'ends')::date
    or (g ? 'responsible' and not exists(select 1 from public.workspace_memberships m
      where m.workspace_id=ws and m.user_id=(g->>'responsible')::uuid and m.status='ACTIVE'
        and public.can_assign_crm_task(m.user_id) for share))
    or g - array['goal','method','starts','ends','metric','responsible'] <> '{}'::jsonb)) then raise exception 'PLAN_INCOMPLETE';end if;
  update public.product_plans set objectives=coalesce(cmd->'objectives','[]'),related_id=(cmd->>'related')::uuid,
   relation_kind=cmd->>'relation',relation_note=cmd->>'relationship' where id=p.id;
  for extra in select value from jsonb_array_elements(cmd->'sources') loop
   ordinal:=ordinal+1;
   if k<>'strategy' or n is null or extra->'confirmed' is distinct from 'true'::jsonb
    or coalesce((extra->>'expires')::date,today)<=today or length(trim(coalesce(extra->>'judgment',''))) not between 1 and 600
    or not exists(select from public.research_projects r join public.customer_needs d on d.project_id=r.id
     where r.workspace_id=ws and r.id=(extra->>'project')::uuid and d.id=(extra->>'need')::uuid
     and d.status='REVIEWED' and public.need_state(d.id)='LIVE' for update of r) then raise exception 'PLAN_DENIED';end if;
   insert into public.plan_evidence(workspace_id,plan_id,position,project_id,need_id,basis,expires,judgment)
    values(ws,p.id,ordinal,(extra->>'project')::uuid,(extra->>'need')::uuid,extra->>'basis',(extra->>'expires')::date,extra->>'judgment');
  end loop;
  if project is not null then$new$);
 if changed=src then raise exception 'Unexpected plan_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$select * into evidence from public.plan_evidence where plan_id=old.id;
  if found and op<>'retire' then$old$,$new$for evidence in select * from public.plan_evidence where plan_id=old.id and
    (op<>'withdraw' or cmd->>'withdrawNeed' is null or need_id=(cmd->>'withdrawNeed')::uuid) order by project_id loop
  if op<>'retire' then$new$);
 if changed=src then raise exception 'Unexpected plan_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$end if;
  if op not in ('retire','withdraw')$old$,$new$end if;end loop;
  if op not in ('retire','withdraw')$new$);
 if changed=src then raise exception 'Unexpected plan_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$erased_at=now() where plan_id=old.id;$old$,$new$erased_at=now() where plan_id=old.id and (cmd->>'withdrawNeed' is null or need_id=(cmd->>'withdrawNeed')::uuid);$new$);
 if changed=src then raise exception 'Unexpected plan_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$and old.goal is not null and a in$old$,$new$and old.goal is not null and coalesce((cmd->>'goalIndex')::int,0) between 0 and jsonb_array_length(old.objectives) and a in$new$);
 if changed=src then raise exception 'Unexpected plan_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$next_day,now());$old$,$new$next_day,now(),case when op='review' then coalesce((cmd->>'goalIndex')::int,0) end);$new$);
 if changed=src then raise exception 'Unexpected plan_commit(jsonb,uuid) body'; end if;
 src:=changed;
 execute src;
end $patch$;

-- Preserve the installed command, including its session, receipt and decision checks.
do $patch$
declare src text:=pg_get_functiondef('public.research_expire()'::regprocedure); changed text;
begin
 changed:=replace(src,$old$where plan_id in (
  select e.plan_id from public.plan_evidence$old$,$new$where (plan_id,position) in (
  select e.plan_id,e.position from public.plan_evidence$new$);
 if changed=src then raise exception 'Unexpected research_expire() body'; end if;
 src:=changed;
 execute src;
end $patch$;

-- One module identity, ordered references to additional stages within the same immutable version.
alter table public.spec_sections add column stage_links jsonb not null default '[]' check(jsonb_typeof(stage_links)='array'
 and jsonb_array_length(stage_links)<=79 and (kind='module' or stage_links='[]'));

-- Preserve the installed command, including its session, receipt and decision checks.
do $patch$
declare src text:=pg_get_functiondef('public.spec_commit(jsonb,uuid)'::regprocedure); changed text;
begin
 changed:=replace(src,$old$title,parent_id,properties)$old$,$new$title,parent_id,properties,stage_links)$new$);
 if changed=src then raise exception 'Unexpected spec_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$x->'properties'
   from jsonb_array_elements(parts)$old$,$new$x->'properties',coalesce(x->'stages','[]')
   from jsonb_array_elements(parts)$new$);
 if changed=src then raise exception 'Unexpected spec_commit(jsonb,uuid) body'; end if;
 src:=changed;
 changed:=replace(src,$old$if exists(select from public.spec_sections a join$old$,$new$if exists(select from public.spec_sections a cross join lateral jsonb_array_elements(a.stage_links) j
    left join public.spec_sections b on b.spec_id=a.spec_id and b.id=(j->>'stage')::uuid and b.kind='stage'
    where a.spec_id=s.id group by a.id,a.parent_id,b.id having count(*)>1 or b.id is null or a.parent_id=b.id
    or bool_or(length(j->>'condition')>600 or j-array['stage','condition']<>'{}'::jsonb)) then raise exception 'SPEC_INVALID';end if;
  if exists(select from public.spec_sections a join$new$);
 if changed=src then raise exception 'Unexpected spec_commit(jsonb,uuid) body'; end if;
 src:=changed;
 execute src;
end $patch$;
