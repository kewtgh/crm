create table public.ai_platform_policies (
  workspace_id uuid primary key references public.workspaces on delete cascade,
  version integer not null default 1 check (version > 0),
  settings jsonb not null
);

create table public.ai_providers (
  workspace_id uuid not null references public.workspaces on delete cascade,
  id uuid not null,
  version integer not null default 1 check (version > 0),
  settings jsonb not null,
  health text check (health in ('AVAILABLE', 'FAILED')),
  checked_at timestamptz,
  primary key (workspace_id, id)
);

create table public.ai_provider_credentials (
  workspace_id uuid not null,
  provider_id uuid not null,
  envelope text not null,
  primary key (workspace_id, provider_id),
  foreign key (workspace_id, provider_id) references public.ai_providers on delete cascade
);

create table public.ai_model_registry (
  workspace_id uuid not null,
  id uuid not null,
  provider_id uuid not null,
  model_key text not null,
  version integer not null default 1 check (version > 0),
  settings jsonb not null,
  primary key (workspace_id, id),
  unique (workspace_id, provider_id, model_key),
  foreign key (workspace_id, provider_id) references public.ai_providers on delete restrict
);

create table public.ai_prompt_registry (
  workspace_id uuid not null references public.workspaces on delete cascade,
  route_key text not null,
  version integer not null check (version > 0),
  guidance text not null check (char_length(guidance) <= 2000),
  primary key (workspace_id, route_key, version)
);

create table public.ai_routes (
  workspace_id uuid not null references public.workspaces on delete cascade,
  route_key text not null,
  version integer not null default 1 check (version > 0),
  settings jsonb not null,
  primary key (workspace_id, route_key)
);

create table public.ai_configuration_audit (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  actor_id uuid references app_auth.accounts on delete set null,
  entity text not null,
  entity_key text not null,
  version integer not null,
  action text not null,
  settings jsonb,
  created_at timestamptz not null default clock_timestamp()
);

create table public.ai_platform_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  actor_id uuid references app_auth.accounts on delete set null,
  request_key uuid not null,
  request_fingerprint text not null,
  route_key text not null,
  module text not null,
  route_version integer not null,
  prompt_version integer not null,
  state text not null default 'PENDING' check (state in ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED')),
  source_contact_id uuid references public.contacts on delete set null,
  source_revision text,
  failure text,
  output_envelope text,
  decision text check (decision in ('ACCEPTED', 'EDITED', 'REJECTED')),
  decision_key uuid,
  decision_fingerprint text,
  decided_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  ended_at timestamptz,
  expires_at timestamptz not null default clock_timestamp() + interval '24 hours',
  unique (workspace_id, actor_id, request_key),
  unique (workspace_id, id)
);

create table public.ai_provider_attempts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  run_id uuid not null,
  provider_id uuid not null,
  model_id uuid not null,
  model_key text not null,
  attempt_number integer not null check (attempt_number between 1 and 3),
  billing_month date not null,
  state text not null default 'RESERVED' check (state in ('RESERVED', 'ESTIMATED', 'NO_CHARGE', 'UNKNOWN', 'RECONCILED')),
  reserved_micros bigint not null check (reserved_micros >= 0),
  cost_micros bigint check (cost_micros >= 0),
  rate_card jsonb not null,
  usage jsonb,
  failure text,
  elapsed_ms integer check (elapsed_ms >= 0),
  started_at timestamptz not null default clock_timestamp(),
  lease_expires_at timestamptz not null default clock_timestamp() + interval '45 seconds',
  settled_at timestamptz,
  reconciled_by uuid references app_auth.accounts on delete set null,
  unique (run_id, attempt_number),
  foreign key (workspace_id, run_id) references public.ai_platform_runs(workspace_id, id) on delete cascade,
  foreign key (workspace_id, provider_id) references public.ai_providers on delete restrict,
  foreign key (workspace_id, model_id) references public.ai_model_registry on delete restrict,
  check ((state in ('ESTIMATED', 'NO_CHARGE', 'RECONCILED')) = (cost_micros is not null))
);

create index ai_runs_actor_recent on public.ai_platform_runs (workspace_id, actor_id, created_at desc);
create index ai_runs_contact on public.ai_platform_runs (source_contact_id) where source_contact_id is not null;
create index ai_runs_pending on public.ai_platform_runs (created_at) where state in ('PENDING', 'RUNNING');
create index ai_runs_expiry on public.ai_platform_runs (expires_at) where output_envelope is not null;
create index ai_attempts_month on public.ai_provider_attempts (workspace_id, billing_month);
create index ai_attempts_provider_time on public.ai_provider_attempts (workspace_id, provider_id, started_at desc);
create index ai_attempts_lease on public.ai_provider_attempts (lease_expires_at) where state = 'RESERVED';
create index ai_audit_recent on public.ai_configuration_audit (workspace_id, created_at desc);

create function public.ai_actor_role(target_workspace uuid)
returns text language sql stable security definer set search_path = pg_catalog, public, app_auth
as $$
  select m.role from public.workspace_memberships m
  join app_auth.accounts a on a.id = m.user_id
  where m.user_id = app_auth.current_user_id() and m.workspace_id = target_workspace
    and target_workspace = public.current_workspace_id()
    and m.status = 'ACTIVE' and a.status = 'ACTIVE'
    and not m.must_change_password and not a.must_change_password
    and (m.role not in ('ADMIN', 'SUPER_ADMIN') or app_auth.current_claims()->>'aal' = 'aal2');
$$;
revoke all on function public.ai_actor_role(uuid) from public;
grant execute on function public.ai_actor_role(uuid) to crm_app;

create function public.ai_active_session(target_workspace uuid, target_session uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, public, app_auth
as $$
  select public.ai_actor_role(target_workspace) is not null and exists (
    select 1 from app_auth.sessions s join app_auth.accounts a on a.id = s.user_id
    where s.id = target_session and s.user_id = app_auth.current_user_id()
      and s.revoked_at is null and s.idle_expires_at > now() and s.absolute_expires_at > now()
      and s.password_version = a.password_version and s.aal = app_auth.current_claims()->>'aal'
  );
$$;
revoke all on function public.ai_active_session(uuid, uuid) from public;
grant execute on function public.ai_active_session(uuid, uuid) to crm_app;

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'ai_platform_policies', 'ai_providers', 'ai_model_registry', 'ai_prompt_registry', 'ai_routes',
    'ai_configuration_audit', 'ai_provider_credentials', 'ai_platform_runs', 'ai_provider_attempts'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, crm_app, crm_system, crm_worker', table_name);
  end loop;

  foreach table_name in array array[
    'ai_platform_policies', 'ai_providers', 'ai_model_registry', 'ai_prompt_registry', 'ai_routes'
  ] loop
    execute format('grant select, insert, update on public.%I to crm_app', table_name);
    execute format('create policy ai_config_read on public.%I for select to crm_app using (public.ai_actor_role(workspace_id) is not null)', table_name);
    execute format('create policy ai_config_admin on public.%I for all to crm_app using (public.ai_actor_role(workspace_id) in (''ADMIN'', ''SUPER_ADMIN'')) with check (public.ai_actor_role(workspace_id) in (''ADMIN'', ''SUPER_ADMIN''))', table_name);
  end loop;
end;
$$;

grant select, insert on public.ai_configuration_audit to crm_app;
create policy ai_admin_audit on public.ai_configuration_audit for all to crm_app
  using (public.ai_actor_role(workspace_id) in ('ADMIN', 'SUPER_ADMIN'))
  with check (actor_id = app_auth.current_user_id() and public.ai_actor_role(workspace_id) in ('ADMIN', 'SUPER_ADMIN'));

-- Only the system role retrieves envelopes. The app role sees presence and can call
-- the administrator-only write function, with no select grant on envelope contents.
grant select on public.ai_provider_credentials to crm_system;
create policy ai_credential_runtime on public.ai_provider_credentials for select to crm_system using (true);
grant select (workspace_id, provider_id) on public.ai_provider_credentials to crm_app;
create policy ai_credential_admin on public.ai_provider_credentials for select to crm_app
  using (public.ai_actor_role(workspace_id) in ('ADMIN', 'SUPER_ADMIN'));

create function public.ai_store_provider_credential(target_workspace uuid, target_provider uuid, next_envelope text)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  if coalesce(public.ai_actor_role(target_workspace), '') not in ('ADMIN', 'SUPER_ADMIN') then
    raise exception 'ai_admin_forbidden';
  end if;
  insert into public.ai_provider_credentials(workspace_id, provider_id, envelope)
  values (target_workspace, target_provider, next_envelope)
  on conflict (workspace_id, provider_id) do update set envelope = excluded.envelope;
end;
$$;
revoke all on function public.ai_store_provider_credential(uuid, uuid, text) from public;
grant execute on function public.ai_store_provider_credential(uuid, uuid, text) to crm_app;

grant select, insert, update on public.ai_platform_runs, public.ai_provider_attempts to crm_app;
create policy ai_run_owner on public.ai_platform_runs for all to crm_app
  using (actor_id = app_auth.current_user_id() and public.ai_actor_role(workspace_id) is not null)
  with check (actor_id = app_auth.current_user_id() and public.ai_actor_role(workspace_id) is not null);
create policy ai_attempt_owner on public.ai_provider_attempts for all to crm_app
  using (exists (select 1 from public.ai_platform_runs r where r.workspace_id = ai_provider_attempts.workspace_id and r.id = run_id))
  with check (exists (select 1 from public.ai_platform_runs r where r.workspace_id = ai_provider_attempts.workspace_id and r.id = run_id));

-- Aggregate the entire workspace while the caller holds its AI advisory transaction lock.
-- RLS on personal runs/attempts still protects the underlying records.
create function public.ai_admission_totals(target_workspace uuid, target_provider uuid, target_run uuid, module_key text)
returns table (workspace_cost bigint, provider_cost bigint, actor_cost bigint, module_cost bigint,
  run_cost bigint, provider_active bigint, provider_recent bigint, actor_today bigint)
language sql security definer set search_path = pg_catalog, public, app_auth
as $$
  select
    coalesce(sum(a.hold) filter (where a.current_month), 0)::bigint,
    coalesce(sum(a.hold) filter (where a.current_month and a.provider_id = target_provider), 0)::bigint,
    coalesce(sum(a.hold) filter (where a.current_month and r.actor_id = app_auth.current_user_id()), 0)::bigint,
    coalesce(sum(a.hold) filter (where a.current_month and r.module = module_key), 0)::bigint,
    coalesce(sum(a.hold) filter (where a.run_id = target_run), 0)::bigint,
    count(*) filter (where a.provider_id = target_provider and a.state = 'RESERVED' and a.lease_expires_at > now()),
    count(*) filter (where a.provider_id = target_provider and a.started_at > now() - interval '1 minute'),
    count(*) filter (where r.actor_id = app_auth.current_user_id()
      and a.started_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC')
  from (
    select x.*, coalesce(x.cost_micros, x.reserved_micros) as hold,
      x.billing_month = date_trunc('month', now() at time zone 'UTC')::date as current_month
    from public.ai_provider_attempts x where x.workspace_id = target_workspace and (
      x.billing_month = date_trunc('month', now() at time zone 'UTC')::date
      or x.started_at >= now() - interval '1 minute' or x.run_id = target_run
    )
  ) a join public.ai_platform_runs r on r.workspace_id = a.workspace_id and r.id = a.run_id
  where public.ai_actor_role(target_workspace) is not null;
$$;
revoke all on function public.ai_admission_totals(uuid, uuid, uuid, text) from public;
grant execute on function public.ai_admission_totals(uuid, uuid, uuid, text) to crm_app;

-- A caller who loses access after dispatch can still settle the one already recorded
-- attempt. The system callback can only update that attempt and its own running run.
create function public.ai_settle_attempt(target_workspace uuid, target_attempt uuid,
  settlement text, charged bigint, counts jsonb, problem text, elapsed integer, envelope text, final_state text)
returns boolean language plpgsql security definer set search_path = pg_catalog, public
as $$
declare owned_run uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('lumina-ai:' || target_workspace::text, 0));
  update public.ai_provider_attempts set state = settlement, cost_micros = charged, usage = counts,
    failure = problem, elapsed_ms = elapsed, settled_at = clock_timestamp()
  where workspace_id = target_workspace and id = target_attempt and state = 'RESERVED'
  returning run_id into owned_run;
  if not found then return false; end if;
  if final_state is not null then
    update public.ai_platform_runs set state = final_state, failure = problem,
      output_envelope = case when route_key <> 'contact.summary' or exists (
        select 1 from public.contacts c where c.id = source_contact_id and c.workspace_id = target_workspace
          and c.archived_at is null and extract(epoch from c.updated_at)::text = source_revision
      ) then envelope end, ended_at = clock_timestamp()
    where workspace_id = target_workspace and id = owned_run and state = 'RUNNING';
  end if;
  return true;
end;
$$;
revoke all on function public.ai_settle_attempt(uuid, uuid, text, bigint, jsonb, text, integer, text, text) from public;
grant execute on function public.ai_settle_attempt(uuid, uuid, text, bigint, jsonb, text, integer, text, text) to crm_system;

create function public.ai_admin_activity(target_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare month_key date := date_trunc('month', now() at time zone 'UTC')::date;
begin
  if coalesce(public.ai_actor_role(target_workspace), '') not in ('ADMIN', 'SUPER_ADMIN') then
    raise exception 'ai_admin_forbidden';
  end if;
  return jsonb_build_object(
    'totals', (select jsonb_build_object(
      'estimatedMicros', coalesce(sum(cost_micros) filter (where state = 'ESTIMATED'), 0),
      'confirmedMicros', coalesce(sum(cost_micros) filter (where state = 'RECONCILED'), 0),
      'heldMicros', coalesce(sum(reserved_micros) filter (where state in ('UNKNOWN', 'RESERVED')), 0),
      'unknownCount', count(*) filter (where state = 'UNKNOWN'), 'attemptCount', count(*)
    ) from public.ai_provider_attempts where workspace_id = target_workspace and billing_month = month_key),
    'activity', coalesce((select jsonb_agg(to_jsonb(a)) from (
      select x.id, x.provider_id, x.model_key, x.attempt_number, x.state, x.cost_micros, x.reserved_micros,
        x.usage, x.elapsed_ms, x.failure, x.started_at, r.actor_id, r.route_key, r.route_version, r.prompt_version, r.module,
        r.state as run_state, r.decision
      from public.ai_provider_attempts x join public.ai_platform_runs r on r.id = x.run_id
      where x.workspace_id = target_workspace order by x.started_at desc, x.id desc limit 100
    ) a), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.ai_admin_activity(uuid) from public;
grant execute on function public.ai_admin_activity(uuid) to crm_app;

create function public.ai_reconcile_attempt(target_workspace uuid, target_attempt uuid, charged bigint)
returns void language plpgsql security definer set search_path = pg_catalog, public, app_auth
as $$
begin
  if coalesce(public.ai_actor_role(target_workspace), '') not in ('ADMIN', 'SUPER_ADMIN') then
    raise exception 'ai_admin_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('lumina-ai:' || target_workspace::text, 0));
  update public.ai_provider_attempts set state = 'RECONCILED', cost_micros = charged,
    reconciled_by = app_auth.current_user_id(), settled_at = clock_timestamp()
  where workspace_id = target_workspace and id = target_attempt and state in ('UNKNOWN', 'ESTIMATED');
  if not found then raise exception 'ai_reconciliation_conflict'; end if;
  insert into public.ai_configuration_audit(workspace_id, actor_id, entity, entity_key, version, action, settings)
  values (target_workspace, app_auth.current_user_id(), 'ATTEMPT', target_attempt::text, 1, 'RECONCILED',
    jsonb_build_object('confirmedMicros', charged));
end;
$$;
revoke all on function public.ai_reconcile_attempt(uuid, uuid, bigint) from public;
grant execute on function public.ai_reconcile_attempt(uuid, uuid, bigint) to crm_app;

create function public.ai_maintain_runs()
returns void language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  update public.ai_provider_attempts a set state = 'UNKNOWN', failure = 'AI_EXECUTION_INTERRUPTED', settled_at = now()
  where a.id in (select id from public.ai_provider_attempts
    where state = 'RESERVED' and lease_expires_at <= now() order by lease_expires_at limit 200 for update skip locked);
  update public.ai_platform_runs r set state = 'FAILED', failure = 'AI_EXECUTION_INTERRUPTED', ended_at = now()
  where r.id in (select id from public.ai_platform_runs
    where state in ('PENDING', 'RUNNING') and created_at < now() - interval '2 minutes'
      and not exists (select 1 from public.ai_provider_attempts a where a.run_id = ai_platform_runs.id and a.state = 'RESERVED')
    order by created_at limit 200 for update skip locked);
  update public.ai_platform_runs r set output_envelope = null
  where r.id in (select id from public.ai_platform_runs where expires_at <= now() and output_envelope is not null
    order by expires_at limit 200 for update skip locked);
end;
$$;
revoke all on function public.ai_maintain_runs() from public;
grant execute on function public.ai_maintain_runs() to crm_worker;

-- Source-bound drafts are derived from a specific contact snapshot and cannot survive
-- source revision or erasure as usable payload. Retain bounded accounting provenance.
create function public.ai_clear_contact_drafts()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' then
    update public.ai_platform_runs set source_contact_id = null, source_revision = null, output_envelope = null
      where source_contact_id = old.id;
    return old;
  end if;
  update public.ai_platform_runs set output_envelope = null
    where source_contact_id = old.id and output_envelope is not null;
  return null;
end;
$$;
revoke all on function public.ai_clear_contact_drafts() from public;
create trigger ai_contact_draft_update after update on public.contacts
for each row when (old.updated_at is distinct from new.updated_at or old.archived_at is distinct from new.archived_at)
execute function public.ai_clear_contact_drafts();
create trigger ai_contact_draft_delete before delete on public.contacts
for each row execute function public.ai_clear_contact_drafts();

create table public.ai_task_receipts (
  run_id uuid not null references public.ai_platform_runs on delete cascade,
  position integer not null check (position between 0 and 5),
  fingerprint text not null,
  task_id uuid references public.crm_tasks on delete set null,
  primary key (run_id, position)
);
alter table public.ai_task_receipts enable row level security;
revoke all on public.ai_task_receipts from public, crm_app, crm_system, crm_worker;

create function public.create_crm_task_from_ai(draft_key uuid, draft_position integer, task_title_zh text, task_title_en text,
  relation_type text, relation_id uuid, relation_label text, task_priority text, task_due_at timestamptz, task_owner uuid)
returns public.crm_tasks language plpgsql security definer set search_path = pg_catalog, public, app_auth, extensions
as $$
declare
  ws uuid := public.current_workspace_id();
  actor uuid := app_auth.current_user_id();
  draft public.ai_platform_runs;
  receipt public.ai_task_receipts;
  result public.crm_tasks;
  signature text;
begin
  if public.ai_actor_role(ws) is null then raise exception 'ai_access_changed'; end if;
  select * into draft from public.ai_platform_runs r where r.workspace_id = ws and r.actor_id = actor and r.request_key = draft_key for update;
  if not found or draft.route_key <> 'task.extract' or draft.state <> 'SUCCEEDED' or draft.decision not in ('ACCEPTED', 'EDITED')
    or draft.decision is null or draft_position not between 0 and 5 then raise exception 'ai_draft_unavailable'; end if;
  signature := encode(extensions.digest(jsonb_build_array(task_title_zh, task_title_en, relation_type, relation_id,
    relation_label, task_priority, extract(epoch from task_due_at), task_owner)::text,'sha256'),'hex');
  select * into receipt from public.ai_task_receipts where run_id = draft.id and position = draft_position;
  if found then
    if receipt.fingerprint <> signature then raise exception 'ai_request_conflict'; end if;
    select * into result from public.crm_tasks where id = receipt.task_id and workspace_id = ws and created_by = actor;
    if not found then raise exception 'ai_draft_unavailable'; end if;
    return result;
  end if;
  if draft.expires_at <= now() or draft.output_envelope is null then raise exception 'ai_draft_expired'; end if;
  if jsonb_array_length(public.crm_duplicate_check('tasks', null, null, task_title_zh, task_title_en)) > 0 then
    raise exception 'duplicate_found';
  end if;
  result := public.create_crm_task(task_title_zh, task_title_en, relation_type, relation_id, relation_label, task_priority, task_due_at, task_owner);
  insert into public.ai_task_receipts(run_id, position, fingerprint, task_id) values(draft.id,draft_position,signature,result.id);
  return result;
end;
$$;
revoke all on function public.create_crm_task_from_ai(uuid, integer, text, text, text, uuid, text, text, timestamptz, uuid) from public;
grant execute on function public.create_crm_task_from_ai(uuid, integer, text, text, text, uuid, text, text, timestamptz, uuid) to crm_app;
