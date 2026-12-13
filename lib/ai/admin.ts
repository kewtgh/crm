import { isStudentRoute, studentPromptOptions } from "./student-contracts";
import { ApiError } from "../api";
import type { PoolClient } from "pg";
import type { AiAdminCommand, AiAdminOverview, AiModel, AiPrompt, AiProvider, AiRoute } from "./contracts";
import { aiKeysReady, sealAiValue } from "./credentials";
import { discoverAiModels } from "./provider-adapters";
import { AiTransportError, approvedProviderBase } from "./provider-http";
import { aiConfigAudit, credentialBinding, loadProviderSecret, readAiActivity, readAiModel, readAiPolicy, readAiProvider, withAiActor, type AiActor } from "./repository";

export function loadAiAdmin(actor: AiActor): Promise<AiAdminOverview> {
  return withAiActor(actor, async (client, workspace) => {
    const policy = await readAiPolicy(client, workspace);
    const providers = await client.query<AiProvider>(`select p.id, p.version, p.settings, p.health, p.checked_at,
      exists(select 1 from public.ai_provider_credentials c where c.workspace_id = p.workspace_id and c.provider_id = p.id) as configured
      from public.ai_providers p where p.workspace_id = $1 order by p.settings->>'name', p.id`, [workspace]);
    const models = await client.query<AiModel>(`select id, provider_id, model_key, version, settings
      from public.ai_model_registry where workspace_id = $1 order by settings->>'name', id`, [workspace]);
    const routes = await client.query<AiRoute>("select route_key, version, settings from public.ai_routes where workspace_id = $1 order by route_key", [workspace]);
    const prompts = await client.query<AiPrompt>(`select route_key, version, guidance from public.ai_prompt_registry
      where workspace_id = $1 order by route_key, version desc`, [workspace]);
    const audit = await client.query<AiAdminOverview["audit"][number]>(`select id, actor_id, entity, entity_key, version, action, created_at
      from public.ai_configuration_audit where workspace_id = $1 order by created_at desc, id desc limit 100`, [workspace]);
    return { policy: policy ?? null, providers: providers.rows, models: models.rows, routes: routes.rows, prompts: prompts.rows,
      ...(await readAiActivity(client, workspace)), audit: audit.rows, runtimeReady: aiKeysReady() };
  }, { capability: "ai.usage.view" });
}

async function requireVersion(client: PoolClient, sql: string, values: unknown[], version: number) {
  const row = (await client.query<{ version: number }>(sql, values)).rows[0];
  if ((row?.version ?? 0) !== version) throw new ApiError("AI_CONFIGURATION_CHANGED", 409);
}

type SaveCommand = Exclude<AiAdminCommand, { kind: "discover" }>;

async function saveAiConfiguration(client: PoolClient, workspace: string, actor: AiActor, command: SaveCommand) {
  if (command.kind === "reconcile") {
    try {
      await client.query("select public.ai_reconcile_attempt($1, $2, $3)", [workspace, command.attemptId, command.confirmedMicros]);
    } catch (error) {
      if (error instanceof Error && error.message === "ai_reconciliation_conflict") throw new ApiError("AI_RECONCILIATION_CONFLICT", 409);
      throw error;
    }
    return;
  }
  const nextVersion = command.version + 1;
  let key: string = workspace;
  let action = command.version ? "UPDATED" : "CREATED";
  switch (command.kind) {
    case "permission": {
      const {studentId,providerId,providerVersion,settings}=command;
      const provider=await readAiProvider(client,workspace,providerId);
      if(!provider || provider.version!==providerVersion || settings.enabled && (provider.settings.dataClass!=="STUDENT" ||
        !provider.settings.policyReference || settings.through<new Date().toISOString().slice(0,10))) throw new ApiError("AI_STUDENT_POLICY",409);
      const student=await client.query("select id from public.students where workspace_id=$1 and id=$2 and public.student_identity_is_live(students)",[workspace,studentId]);
      if(!student.rowCount) throw new ApiError("AI_SOURCE_UNAVAILABLE",404);
      await requireVersion(client,"select version from public.ai_student_permissions where workspace_id=$1 and student_id=$2 and provider_id=$3",
        [workspace,studentId,providerId],command.version);
      const result=await client.query<{id:string}>(`insert into public.ai_student_permissions(workspace_id,student_id,provider_id,provider_version,version,settings)
        values($1,$2,$3,$4,$5,$6) on conflict(workspace_id,student_id,provider_id) do update
        set version=excluded.version,settings=excluded.settings,provider_version=excluded.provider_version returning id`,
        [workspace,studentId,providerId,providerVersion,nextVersion,settings]);
      return aiConfigAudit(client,actor,"PERMISSION",result.rows[0].id,nextVersion,settings.enabled?"APPROVED":"REVOKED",
        {providerId,providerVersion,fields:settings.fields,routes:settings.routes});
    }
    case "policy": {
      await requireVersion(client, "select version from public.ai_platform_policies where workspace_id = $1", [workspace], command.version);
      await client.query(`insert into public.ai_platform_policies(workspace_id, settings, version) values($1,$2,$3)
        on conflict(workspace_id) do update set settings=excluded.settings, version=excluded.version`, [workspace, command.settings, nextVersion]);
      break;
    }
    case "provider": {
      key = command.id;
      const prior = await readAiProvider(client, workspace, command.id);
      if ((prior?.version ?? 0) !== command.version) throw new ApiError("AI_CONFIGURATION_CHANGED", 409);
      if (command.settings.enabled || !prior || command.apiKey || command.settings.baseUrl !== prior.settings.baseUrl) {
        approvedProviderBase(command.settings);
      }
      const endpointChanged = prior && (prior.settings.kind !== command.settings.kind || prior.settings.baseUrl !== command.settings.baseUrl);
      const configured = (await client.query("select 1 from public.ai_provider_credentials where workspace_id=$1 and provider_id=$2", [workspace, key])).rowCount;
      if (!command.apiKey && (endpointChanged && configured || command.settings.enabled && !configured)) throw new ApiError("AI_PROVIDER_SECRET_REQUIRED", 409);
      if (command.apiKey && !aiKeysReady()) throw new ApiError("AI_CRYPTO_KEY_UNAVAILABLE", 503);
      await client.query(`insert into public.ai_providers(workspace_id, id, settings, version) values($1,$2,$3,$4)
        on conflict(workspace_id,id) do update set settings=excluded.settings, version=excluded.version,
          health=case when $5 then null else ai_providers.health end, checked_at=case when $5 then null else ai_providers.checked_at end`,
      [workspace, key, command.settings, nextVersion, Boolean(endpointChanged || command.apiKey)]);
      if (command.apiKey) {
        await client.query("select public.ai_store_provider_credential($1,$2,$3)",
        [workspace, key, sealAiValue(command.apiKey, credentialBinding(workspace, key))]);
        if (prior && configured) action = "CREDENTIAL_ROTATED";
      }
      break;
    }
    case "model": {
      key = command.id;
      const prior = await readAiModel(client, workspace, key);
      if ((prior?.version ?? 0) !== command.version) throw new ApiError("AI_CONFIGURATION_CHANGED", 409);
      if (prior && (prior.provider_id !== command.providerId || prior.model_key !== command.modelKey)) throw new ApiError("AI_MODEL_IDENTITY_IMMUTABLE", 409);
      const provider = await readAiProvider(client, workspace, command.providerId);
      if (!provider || provider.settings.kind === "GEMINI" && !/^[\w.-]+$/.test(command.modelKey)) throw new ApiError("AI_MODEL_INVALID", 409);
      const duplicate = await client.query("select 1 from public.ai_model_registry where workspace_id=$1 and provider_id=$2 and model_key=$3 and id<>$4",
        [workspace, command.providerId, command.modelKey, key]);
      if (duplicate.rowCount) throw new ApiError("AI_MODEL_EXISTS", 409);
      await client.query(`insert into public.ai_model_registry(workspace_id,id,provider_id,model_key,settings,version) values($1,$2,$3,$4,$5,$6)
        on conflict(workspace_id,id) do update set settings=excluded.settings,version=excluded.version`,
      [workspace, key, command.providerId, command.modelKey, command.settings, nextVersion]);
      break;
    }
    case "prompt": {
      if(isStudentRoute(command.route)&&!studentPromptOptions(command.route).some(p=>p===command.guidance))
        throw new ApiError("AI_PROMPT_UNAVAILABLE",409);
      key = command.route;
      await requireVersion(client, `select version from public.ai_prompt_registry where workspace_id=$1 and route_key=$2 order by version desc limit 1`,
        [workspace, key], command.version);
      await client.query("insert into public.ai_prompt_registry(workspace_id,route_key,version,guidance) values($1,$2,$3,$4)",
        [workspace, key, nextVersion, command.guidance]);
      action = "PUBLISHED";
      break;
    }
    case "route": {
      key = command.route;
      await requireVersion(client, "select version from public.ai_routes where workspace_id=$1 and route_key=$2", [workspace, key], command.version);
      const settings = command.settings;
      const requiredClass=isStudentRoute(command.route)?"STUDENT":"INTERNAL";
      if (settings.promptVersion && !(await client.query("select 1 from public.ai_prompt_registry where workspace_id=$1 and route_key=$2 and version=$3",
        [workspace, key, settings.promptVersion])).rowCount) throw new ApiError("AI_PROMPT_UNAVAILABLE", 409);
      for (const id of [settings.primaryModel, ...settings.fallbackModels]) {
        const model = await readAiModel(client, workspace, id);
        const provider = model && await readAiProvider(client, workspace, model.provider_id);
        if (!model || !provider || settings.enabled && (!model.settings.enabled || model.settings.outputMode === "TEXT" || !provider.settings.enabled || provider.settings.dataClass !== requiredClass || settings.dataClass !== requiredClass || settings.maxOutputTokens > model.settings.maxOutput || settings.temperature !== null && !model.settings.supportsTemperature)) {
          throw new ApiError("AI_ROUTE_MODEL_INELIGIBLE", 409);
        }
      }
      await client.query(`insert into public.ai_routes(workspace_id,route_key,settings,version) values($1,$2,$3,$4)
        on conflict(workspace_id,route_key) do update set settings=excluded.settings,version=excluded.version`, [workspace, key, settings, nextVersion]);
      break;
    }
  }
  await aiConfigAudit(client, actor, command.kind.toUpperCase(), key, nextVersion, action, "settings" in command ? command.settings : null);
}

async function discover(actor: AiActor, providerId: string) {
  const prepared = await withAiActor(actor, async (client, workspace) => {
    const provider = await readAiProvider(client, workspace, providerId);
    if (!provider) throw new ApiError("AI_PROVIDER_UNAVAILABLE", 404);
    const secret = await loadProviderSecret(workspace, providerId);
    const allowed = await client.query(`update public.ai_providers set checked_at=clock_timestamp()
      where workspace_id=$1 and id=$2 and (checked_at is null or checked_at < now() - interval '15 seconds')`, [workspace, providerId]);
    if (!allowed.rowCount) throw new ApiError("AI_DISCOVERY_RATE_LIMIT", 429);
    return { provider, secret };
  }, { lock: true, capability: "ai.manage" });
  const discovery = await discoverAiModels(prepared.provider.settings, prepared.secret).catch(() => null);
  await withAiActor(actor, async (client, workspace) => {
    const updated = await client.query(`update public.ai_providers set health=$4 where workspace_id=$1 and id=$2 and version=$3`,
      [workspace, providerId, prepared.provider.version, discovery ? "AVAILABLE" : "FAILED"]);
    if (!updated.rowCount) throw new ApiError("AI_CONFIGURATION_CHANGED", 409);
    await aiConfigAudit(client, actor, "PROVIDER", providerId, prepared.provider.version, discovery ? "DISCOVERY_SUCCEEDED" : "DISCOVERY_FAILED");
  }, { lock: true, capability: "ai.manage" });
  if (!discovery) throw new ApiError("AI_DISCOVERY_FAILED", 502);
  return discovery;
}

export async function executeAiAdminCommand(actor: AiActor, command: AiAdminCommand) {
  try {
    if (command.kind === "discover") return await discover(actor, command.id);
    const capability = command.kind === "permission" || command.kind === "policy" || command.kind === "reconcile" ? "ai.policies.manage" : "ai.manage";
    await withAiActor(actor, (client, workspace) => saveAiConfiguration(client, workspace, actor, command), { lock: true, capability });
    return { saved: true };
  } catch (error) {
    if (error instanceof AiTransportError) throw new ApiError(error.code, 400);
    throw error;
  }
}

export function readStudentPermission(actor:AiActor,student:string,provider:string) {
  return withAiActor(actor,async(client,ws)=>{
    const row=await client.query("select version,provider_version,settings from public.ai_student_permissions where workspace_id=$1 and student_id=$2 and provider_id=$3",[ws,student,provider]);
    return {permission:row.rows[0]??null};
  },{capability:"ai.policies.manage"});
}
