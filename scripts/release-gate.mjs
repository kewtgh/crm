import { isolatedDatabase, productionServer } from "./lib/synthetic-stack.mjs";
import { boundedSeconds, runBounded } from "./lib/bounded-process.mjs";
import {
  assertProxyFreeEnvironment,
  directRuntimeEnvironment,
} from "./lib/direct-environment.mjs";

const inheritedDirectEnvironment = directRuntimeEnvironment(process.env);
for (const key of Object.keys(process.env)) {
  if (!(key in inheritedDirectEnvironment)) delete process.env[key];
}
assertProxyFreeEnvironment(process.env, "Release gate environment");
process.env.DO_NOT_TRACK = "1";


const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("npm_execpath is required; run this gate through npm run release:gate");

const totalSeconds = boundedSeconds(process.env.RELEASE_GATE_TOTAL_TIMEOUT_SECONDS, 2200, "RELEASE_GATE_TOTAL_TIMEOUT_SECONDS");
const defaultIdleSeconds = boundedSeconds(process.env.RELEASE_GATE_IDLE_TIMEOUT_SECONDS, 90, "RELEASE_GATE_IDLE_TIMEOUT_SECONDS");
const gateStartedAt = Date.now();
const gateDeadline = gateStartedAt + totalSeconds * 1_000;

function remainingMilliseconds() {
  return Math.max(0, gateDeadline - Date.now());
}

async function stage(label, command, args, timeoutSeconds, idleSeconds = defaultIdleSeconds, env = process.env) {
  const remaining = remainingMilliseconds();
  if (remaining < 1_000) throw new Error(`Release gate exceeded its ${totalSeconds}s total limit before ${label}`);
  const timeoutMs = Math.min(timeoutSeconds * 1_000, remaining);
  process.stdout.write(
    `\n[release-gate] ${label}: limit=${Math.round(timeoutMs / 1_000)}s, `
    + `idle=${Math.min(idleSeconds * 1_000, timeoutMs) / 1_000}s, `
    + `gate remaining=${Math.round(remaining / 1_000)}s\n`,
  );
  await runBounded({
    command,
    args,
    label,
    timeoutMs,
    idleTimeoutMs: Math.min(idleSeconds * 1_000, timeoutMs),
    heartbeatMs: 15_000,
    env,
  });
}

const npmStage = (label, args, timeoutSeconds, idleSeconds, env) => stage(
  label,
  process.execPath,
  [npmCli, ...args],
  timeoutSeconds,
  idleSeconds,
  env,
);

// Only the isolated fixture feeds legacy smokes. Preparation, audits and contracts
// are separate, mandatory dependencies in the release plan.
const {env,dispose}=await isolatedDatabase();
let stop;
try{
  const appUrl=env.APP_URL;
  Object.assign(process.env,env);
  for(const key of Object.keys(process.env))if((key.startsWith("QA_") && key!=="QA_RUN_ID") || key==="ADMIN_CREDENTIAL_OUTPUT_PATH")delete process.env[key];
  await npmStage("bootstrap",["run","db:bootstrap"],90);
  await npmStage("migrate",["run","db:migrate"],120);
  await npmStage("PostgreSQL validation",["run","db:validate"],90);
  await npmStage("administrator",["run","auth:bootstrap-admin"],90);
  delete process.env.ADMIN_PASSWORD;
await npmStage("PostgreSQL migration manifest", ["run", "db:migrations:verify"], 60, 30);
await npmStage("PostgreSQL auth and RLS smoke", ["run", "db:smoke"], 120, 60);
await npmStage("phase 2 business smoke", ["run", "smoke:phase2:raw"], 180, 90);
await npmStage("v0.9 business smoke", ["run", "smoke:v09:raw"], 180, 90);

  stop=await productionServer(process.env);
  await npmStage("production asset QA", ["run", "qa:assets:raw"], 90, 45);
  await npmStage("HTTP v0.9 smoke", ["run", "smoke:http-v09:raw"], 120, 60);
  await npmStage("HTTP v1.0 smoke", ["run", "smoke:http-v10:raw"], 120, 60);
  await npmStage("v1.1 business smoke", ["run", "smoke:v11:raw"], 180, 90);
  await npmStage("export artifact smoke", ["run", "smoke:exports:raw"], 180, 90);
  await npmStage(
    "real device authentication smoke",
    ["run", "smoke:auth-device:raw"],
    240,
    90,
    { ...process.env, AUTH_SMOKE_BASE_URL: appUrl, AUTH_SMOKE_OFFLINE: "1" },
  );
  await npmStage("pinned Chromium 1260 UI QA", ["run", "qa:chromium-1260"], 1260, 65);
 } finally {
  try{stop?.()}finally{dispose()}
}
console.log("Release gate passed isolated smoke and browser stages",Date.now()-gateStartedAt);
