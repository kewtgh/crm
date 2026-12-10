import type { PoolClient } from "pg";
import { ApiError } from "../api";
import { hasCapability, type Capability } from "../capabilities";
import { withDatabaseContext, type AuthorizationContext } from "../db/context";
import { poolQuery } from "../db/pools";
import type { AppRole } from "../roles";
import { aiCatalog, type AiAdminOverview, type AiModel, type AiProvider, type AiRoute, type AiRouteKey, type PolicySettings, type Versioned } from "./contracts";
import { unsealAiValue } from "./credentials";

export type AiActor = { authorization: AuthorizationContext; id: string };

export function withAiActor<T>(actor: AiActor, callback: (client: PoolClient, workspace: string) => Promise<T>,
  options: { lock?: boolean; capability?: Capability; route?: AiRouteKey } = {}) {
  const { workspaceId } = actor.authorization;
  return withDatabaseContext({ kind: "user", authorization: actor.authorization }, async (client) => {
    if (options.lock) await client.query("select pg_advisory_xact_lock(hashtextextended('lumina-ai:' || $1::text, 0))", [workspaceId]);
    const { rows: [identity] } = await client.query<{ role: AppRole | null; valid: boolean }>(
      "select public.ai_actor_role($1) as role, public.ai_active_session($1, $2) as valid", [workspaceId, actor.id]);
    if (!identity?.valid || !identity.role || identity.role !== actor.authorization.role) throw new ApiError("AI_ACCESS_CHANGED", 403);
    const routeCapability = options.route ? aiCatalog[options.route].capability : null;
    if ((options.capability && !hasCapability(identity.role, options.capability)) || (routeCapability && !hasCapability(identity.role, routeCapability))) {
      throw new ApiError("CAPABILITY_FORBIDDEN", 403);
    }
    return callback(client, workspaceId);
  });
}

export async function readAiPolicy(client: PoolClient, workspace: string) {
  return (await client.query<Versioned<PolicySettings>>(
    "select version, settings from public.ai_platform_policies where workspace_id = $1", [workspace])).rows[0];
}

export async function readAiRoute(client: PoolClient, workspace: string, route: AiRouteKey) {
  return (await client.query<AiRoute>(
    "select route_key, version, settings from public.ai_routes where workspace_id = $1 and route_key = $2", [workspace, route])).rows[0];
}

export async function readAiProvider(client: PoolClient, workspace: string, id: string) {
  return (await client.query<Omit<AiProvider, "configured">>(
    "select id, version, settings, health, checked_at from public.ai_providers where workspace_id = $1 and id = $2", [workspace, id])).rows[0];
}

export async function readAiModel(client: PoolClient, workspace: string, id: string) {
  return (await client.query<AiModel>(
    "select id, provider_id, model_key, version, settings from public.ai_model_registry where workspace_id = $1 and id = $2", [workspace, id])).rows[0];
}

export function credentialBinding(workspace: string, provider: string) { return `ai-provider:${workspace}:${provider}`; }
export function draftBinding(workspace: string, run: string) { return `ai-draft:${workspace}:${run}`; }

export async function loadProviderSecret(workspace: string, provider: string) {
  const { rows } = await poolQuery<{ envelope: string }>("system",
    "select envelope from public.ai_provider_credentials where workspace_id = $1 and provider_id = $2", [workspace, provider]);
  if (!rows[0]) throw new ApiError("AI_PROVIDER_SECRET_REQUIRED", 409);
  try { return unsealAiValue(rows[0].envelope, credentialBinding(workspace, provider)); }
  catch { throw new ApiError("AI_PROVIDER_SECRET_UNAVAILABLE", 503); }
}

export async function aiConfigAudit(client: PoolClient, actor: AiActor, entity: string, key: string,
  version: number, action: string, settings: unknown = null) {
  await client.query(`insert into public.ai_configuration_audit (workspace_id, actor_id, entity, entity_key, version, action, settings)
    values ($1,$2,$3,$4,$5,$6,$7::jsonb)`, [actor.authorization.workspaceId, actor.authorization.userId, entity, key, version, action,
    settings === null ? null : JSON.stringify(settings)]);
}

export async function readAiActivity(client: PoolClient, workspace: string) {
  return (await client.query<{ data: Pick<AiAdminOverview, "totals" | "activity"> }>(
    "select public.ai_admin_activity($1) as data", [workspace])).rows[0].data;
}
