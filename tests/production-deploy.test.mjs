import assert from "node:assert/strict";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  assertPathWithin,
  classifyPersistedDeployment,
  FINALIZED_DEPLOYMENT_RESULTS,
  isSystemdServiceInProgress,
  PRODUCTION_DEPLOY_LOCK_PATH,
  validatePendingRequestForRecovery,
  validateDirectoryMetadata,
  writeExclusiveRequest,
} from "../scripts/lib/production-deploy-core.mjs";
import {
  CONTROL_PLANE_FINALIZATION_FAILED,
  ControlPlaneFinalizationError,
  finalizeTerminalDeployment,
  terminalRequestIsArchived,
} from "../scripts/lib/deployment-finalization.mjs";
import {
  assertRootlessDockerHost,
  assertRootlessDockerInfo,
  expectedRootlessDockerHost,
  LUMINA_ROOTLESS_DOCKER_DATA_ROOT,
} from "../scripts/lib/rootless-docker.mjs";
import { updateProductionSource } from "../scripts/lib/git-source-update.mjs";
import {
  acceptedReleaseMatchesRequest,
  assertReleaseModeAllowed,
  createAcceptedRelease,
  extractSensitiveEnvironmentValues,
  ProductionReleaseWorkflowError,
  redactDeploymentSecrets,
  releaseFailureRollbackPlan,
  runProductionReleaseWorkflow,
} from "../scripts/lib/production-deploy-workflow.mjs";
import {
  backupMode,
  backupRetentionPolicy,
  backupSetsToRetire,
  managedBackupSets,
  matchingEncryptedObjectsPath,
  resolveBackupFile,
  verifyBackupStorage,
} from "../scripts/lib/backup-policy.mjs";
import { backupProtectionPlan, readBackupProtection } from "../scripts/lib/backup-protection.mjs";
import {
  assertAllowedDockerArguments,
  buildkitPruneArguments,
  builderCreateArguments,
  dockerEnvironment,
  dockerProxyMarkerContract,
  ensureCanonicalDockerConfigDirectory,
  LUMINA_BUILDX_CONFIG_ROOT,
  LUMINA_BUILDKIT_NETWORK_MODE,
  LUMINA_DOCKER_CONFIG_ROOT,
  parseDockerProxy,
  redactMaintenance,
  selectLuminaImageCandidates,
  validateBuilderInspect,
  validateBuilderMarker,
} from "../deploy/libexec/lumina-crm-storage-maintenance.mjs";
import {
  DOCKER_BUILD_PROXY_KEYS,
  dockerBuildEnvironment,
  dockerBuildProxyArguments,
  parseDockerBuildProxy,
  validateBuildxInspectContract,
} from "../scripts/lib/docker-build-proxy.mjs";
import {
  assertProductionSecretSources,
  LUMINA_CONFIGURATION_ROOT,
  LUMINA_REQUIRED_SECRET_SOURCE_FILES,
  LUMINA_SECRET_SOURCES_ROOT,
  validateSecretSourceMetadata,
} from "../scripts/lib/production-secret-sources.mjs";
import {
  appVersionFromSource,
  assertReleaseVersionConsistency,
} from "../scripts/lib/release-version.mjs";
import { EMAIL_DELIVERY_RUNTIME_KEYS } from "../lib/email-delivery-runtime.mjs";
import {
  TargetRuntimeContractError,
  validateTargetRuntimeContract,
} from "../scripts/lib/target-runtime-contract.mjs";

const repositoryFile = (value) => new URL(`../${value}`, import.meta.url);
const source = (value) => readFile(repositoryFile(value), "utf8");

function sourceGitDouble({ fetchError } = {}) {
  const calls = [];
  const commit = "a".repeat(40);
  const git = async (label, args, options = {}) => {
    calls.push({
      label,
      args: [...args],
      options: {
        ...options,
        environment: options.environment ? { ...options.environment } : undefined,
      },
    });
    if (args[0] === "branch") return { stdout: "main" };
    if (args[0] === "remote") return { stdout: "git@github.com:kewtgh/crm.git" };
    if (args[0] === "status") return { stdout: "" };
    if (args[0] === "fetch") {
      if (fetchError) throw fetchError;
      return { stdout: "" };
    }
    if (args[0] === "merge") return { stdout: "Already up to date." };
    if (args[0] === "rev-parse") return { stdout: commit };
    throw new Error(`Unexpected Git invocation: ${args.join(" ")}`);
  };
  return { calls, commit, git };
}

function releaseWorkflowDouble({ failAt } = {}) {
  const calls = [];
  const target = {
    commit: "a".repeat(40),
    version: "3.8.2",
    currentImage: `lumina-crm:${"a".repeat(40)}`,
    operationsImage: `lumina-crm-ops:${"a".repeat(40)}`,
  };
  const operation = (name, result) => async () => {
    calls.push(name);
    if (failAt === name) throw new Error(`failed at ${name}`);
    return result;
  };
  return {
    calls,
    target,
    operations: {
      targetCommit: target.commit,
      prepare: operation("prepare"),
      resolveTarget: operation("resolve-target", target),
      buildImages: operation("build"),
      writeCandidateEnvironment: operation("candidate-env", "candidate.env"),
      preflightSecretSources: operation("secret-preflight"),
      preflightTargetRuntimeContract: operation("target-runtime-preflight"),
      startPostgres: operation("postgres"),
      bootstrapDatabase: operation("db-bootstrap"),
      verifyMigrations: operation("migration-verify"),
      markMigrationMayHaveChanged: operation("migration-may-have-changed"),
      migrate: operation("migrate"),
      bootstrapAdmin: operation("bootstrap-admin"),
      captureReleaseHealthBaseline: operation("release-health-baseline", {
        checks:{environment:true,auth:true,database:true,workers:true},
        metrics:{failedJobs:0,stuckJobs:0,missingWorkers:0,staleWorkers:0},
      }),
      switchApplication: operation("switch"),
      acceptRuntime: operation("acceptance", {
        status:"HEALTHY",baselineFailedJobs:0,finalFailedJobs:0,stuckJobs:0,warnings:[],
      }),
    },
  };
}

test("keeps controller paths and request state inside exact deployment roots", async () => {
  const root = path.resolve("deployment-state");
  assert.equal(
    assertPathWithin(root, path.join(root, "latest.log"), {
      directChild: true,
      label: "Deployment log",
    }),
    path.join(root, "latest.log"),
  );
  assert.throws(
    () => assertPathWithin(root, path.join(root, "..", "outside")),
    /stay below/,
  );
  assert.throws(
    () => assertPathWithin(root, path.join(root, "nested", "log"), { directChild: true }),
    /direct child/,
  );
  assert.equal(validateDirectoryMetadata({
    isDirectory: () => true,
    isSymbolicLink: () => false,
  }), true);
  assert.throws(() => validateDirectoryMetadata({
    isDirectory: () => true,
    isSymbolicLink: () => true,
  }), /not a symlink/);

  const directory = await mkdtemp(path.join(os.tmpdir(), "lumina-deploy-test-"));
  const requestPath = path.join(directory, "request.json");
  const request = { requestId: "12345678-1234-1234-1234-123456789abc", mode: "deploy" };
  try {
    await writeExclusiveRequest({ writeFile }, requestPath, request);
    await assert.rejects(
      () => writeExclusiveRequest({ writeFile }, requestPath, request),
      /already pending or running/,
    );
    assert.deepEqual(
      classifyPersistedDeployment({
        serviceActive: false,
        request,
        latest: { requestId: request.requestId, deploymentId: "finished", result: "FAILED" },
      }),
      { state: "PENDING_RECONCILIATION_REQUIRED", requestId: request.requestId },
    );
    assert.deepEqual(
      classifyPersistedDeployment({
        serviceActive: false,
        request: null,
        latest: {
          requestId: request.requestId,
          deploymentId: "finished",
          result: "FAILED",
          finalizationComplete: true,
        },
      }),
      { state: "FAILED", deploymentId: "finished" },
    );
    assert.deepEqual(
      classifyPersistedDeployment({ serviceActive: false, request, latest: null }),
      { state: "PENDING_RECONCILIATION_REQUIRED", requestId: request.requestId },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("every terminal mode atomically archives its request before publishing latest", async (t) => {
  const cases = [
    ["deploy", "SUCCESS"],
    ["initialize", "SUCCESS"],
    ["recover", "RECOVERED"],
    ["rollback", "ROLLBACK_OK"],
    ["deploy", "FAILED"],
    ["deploy", "FAILED_ROLLED_BACK"],
    ["deploy", "FAILED_ROLLBACK_REQUIRED"],
    ["rollback", "ROLLBACK_FAILED"],
  ];
  for (const [mode, result] of cases) {
    await t.test(`${mode} ${result}`, async () => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "lumina-finalization-"));
      try {
        const requestPath = path.join(directory, "request.json");
        const requestArchivePath = path.join(directory, `request-deployment-${mode}-${result}.json`);
        const statusPath = path.join(directory, "deployment.json");
        const latestPath = path.join(directory, "latest.json");
        const acceptedPath = path.join(directory, "last-success.json");
        const composePath = path.join(directory, "compose.env");
        const request = { requestId: `request-${mode}-${result}`, mode };
        writeFileSync(requestPath, `${JSON.stringify(request)}\n`);
        writeFileSync(acceptedPath, "accepted-release\n");
        writeFileSync(composePath, "LUMINA_IMAGE=accepted\n");
        const events = [];
        const atomicWrite = (file, content) => {
          events.push(`write:${path.basename(file)}`);
          writeFileSync(file, content);
        };
        const finalized = finalizeTerminalDeployment({
          currentState: { deploymentId: `deployment-${mode}-${result}`, requestId: request.requestId, mode },
          result,
          update: { applicationAccepted: result === "SUCCESS" || result === "RECOVERED" || result === "ROLLBACK_OK" },
          startedAt: new Date("2026-08-03T00:00:00.000Z"),
          finishedAt: new Date("2026-08-03T00:00:01.000Z"),
          requestPath,
          requestArchivePath,
          statusPath,
          latestPath,
          exists: existsSync,
          rename: (source, destination) => {
            events.push("archive-request");
            renameSync(source, destination);
          },
          atomicWrite,
        });
        assert.equal(existsSync(requestPath), false);
        assert.equal(existsSync(requestArchivePath), true);
        assert.equal(JSON.parse(readFileSync(requestArchivePath, "utf8")).requestId, request.requestId);
        assert.equal(
          events.indexOf("archive-request") < events.indexOf(`write:${path.basename(latestPath)}`),
          true,
        );
        assert.equal(JSON.parse(readFileSync(latestPath, "utf8")).finalizationComplete, true);
        assert.equal(JSON.parse(readFileSync(statusPath, "utf8")).result, result);
        assert.equal(readFileSync(acceptedPath, "utf8"), "accepted-release\n");
        assert.equal(readFileSync(composePath, "utf8"), "LUMINA_IMAGE=accepted\n");
        assert.equal(terminalRequestIsArchived({
          latest: finalized,
          requestExists: existsSync(requestPath),
          archivedRequest: JSON.parse(readFileSync(requestArchivePath, "utf8")),
        }), true);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  }
  assert.deepEqual([...FINALIZED_DEPLOYMENT_RESULTS].sort(), [
    "FAILED", "FAILED_ROLLBACK_REQUIRED", "FAILED_ROLLED_BACK", "RECOVERED",
    "ROLLBACK_FAILED", "ROLLBACK_OK", "SUCCESS",
  ]);
});

test("accepted application archive failure remains a control-plane failure", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumina-finalization-failure-"));
  try {
    const requestPath = path.join(directory, "request.json");
    const requestArchivePath = path.join(directory, "request-deployment.json");
    const statusPath = path.join(directory, "deployment.json");
    const latestPath = path.join(directory, "latest.json");
    writeFileSync(requestPath, '{"requestId":"accepted-request","mode":"deploy"}\n');
    writeFileSync(requestArchivePath, "archive collision\n");
    assert.throws(
      () => finalizeTerminalDeployment({
        currentState: { deploymentId: "deployment", requestId: "accepted-request", mode: "deploy" },
        result: "SUCCESS",
        update: { applicationAccepted: true },
        startedAt: new Date("2026-08-03T00:00:00.000Z"),
        requestPath,
        requestArchivePath,
        statusPath,
        latestPath,
        exists: existsSync,
        rename: renameSync,
        atomicWrite: (file, content) => writeFileSync(file, content),
      }),
      (error) => error instanceof ControlPlaneFinalizationError
        && error.message === CONTROL_PLANE_FINALIZATION_FAILED,
    );
    const latest = JSON.parse(readFileSync(latestPath, "utf8"));
    assert.equal(latest.result, CONTROL_PLANE_FINALIZATION_FAILED);
    assert.equal(latest.applicationResult, "SUCCESS");
    assert.equal(latest.applicationAccepted, true);
    assert.equal(latest.finalizationComplete, false);
    assert.equal(existsSync(requestPath), true);
    assert.doesNotMatch(JSON.stringify(latest), /DEPLOY(?:MENT)?_FAILED/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("accepted application status-write failure remains a control-plane failure", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumina-finalization-write-failure-"));
  try {
    const requestPath = path.join(directory, "request.json");
    const requestArchivePath = path.join(directory, "request-deployment.json");
    const statusPath = path.join(directory, "deployment.json");
    const latestPath = path.join(directory, "latest.json");
    writeFileSync(requestPath, '{"requestId":"accepted-request","mode":"deploy"}\n');
    let firstStatusWrite = true;
    assert.throws(
      () => finalizeTerminalDeployment({
        currentState: { deploymentId: "deployment", requestId: "accepted-request", mode: "deploy" },
        result: "SUCCESS",
        update: { applicationAccepted: true },
        startedAt: new Date("2026-08-03T00:00:00.000Z"),
        requestPath,
        requestArchivePath,
        statusPath,
        latestPath,
        exists: existsSync,
        rename: renameSync,
        atomicWrite: (file, content) => {
          if (file === statusPath && firstStatusWrite) {
            firstStatusWrite = false;
            throw new Error("injected status write failure");
          }
          writeFileSync(file, content);
        },
      }),
      (error) => error instanceof ControlPlaneFinalizationError
        && error.message === CONTROL_PLANE_FINALIZATION_FAILED,
    );
    const latest = JSON.parse(readFileSync(latestPath, "utf8"));
    assert.equal(latest.result, CONTROL_PLANE_FINALIZATION_FAILED);
    assert.equal(latest.applicationResult, "SUCCESS");
    assert.equal(latest.applicationAccepted, true);
    assert.equal(existsSync(requestPath), true);
    assert.equal(existsSync(requestArchivePath), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("controller waits for the matching archived request before accepting a terminal result", async () => {
  const controller = await source("scripts/deploy-production.mjs");
  const latest = {
    requestId: "request-1",
    mode: "deploy",
    result: "SUCCESS",
    finalizationComplete: true,
    requestArchived: true,
  };
  const archivedRequest = { requestId: "request-1", mode: "deploy" };
  assert.equal(terminalRequestIsArchived({ latest, requestExists: true, archivedRequest }), false);
  assert.equal(terminalRequestIsArchived({
    latest: { ...latest, finalizationComplete: false },
    requestExists: false,
    archivedRequest,
  }), false);
  assert.equal(terminalRequestIsArchived({ latest, requestExists: false, archivedRequest }), true);
  assert.match(controller, /if \(!requestFinalizationComplete\(latest\)\)/);
  assert.match(controller, /controlPlaneFailureRecord\(latest\) \?\? latest/);
  assert.doesNotMatch(controller, /rmSync\(requestPath/);
});

test("classifies every active systemd oneshot state and fixed deployment lock", () => {
  assert.equal(PRODUCTION_DEPLOY_LOCK_PATH, "/var/lib/lumina-crm/deploy.lock");
  for (const state of ["activating", "active", "reloading", "deactivating"]) {
    assert.equal(isSystemdServiceInProgress(state), true);
  }
  for (const state of ["inactive", "failed", "dead", ""]) {
    assert.equal(isSystemdServiceInProgress(state), false);
  }
});

test("release metadata, runtime APP_VERSION, README, health responses, and verification stay aligned", async () => {
  const [packageText, versionSource, readme, healthRoute, runner, dockerfile] = await Promise.all([
    source("package.json"),
    source("lib/version.ts"),
    source("README.md"),
    source("app/api/health/route.ts"),
    source("scripts/deploy-production-runner.mjs"),
    source("Dockerfile"),
  ]);
  const packageVersion = JSON.parse(packageText).version;
  assert.equal(
    assertReleaseVersionConsistency({ packageVersion, appVersionSource: versionSource, readmeSource: readme }),
    packageVersion,
  );
  assert.equal(appVersionFromSource(versionSource), packageVersion);
  assert.match(healthRoute, /import \{ APP_VERSION \} from "@\/lib\/version"/);
  assert.equal((healthRoute.match(/version: APP_VERSION/g) ?? []).length, 3);
  assert.doesNotMatch(healthRoute, /version:\s*["'`]\d+\.\d+\.\d+/);
  assert.match(runner, /expectedVersion && body\?\.version !== expectedVersion/);
  assert.match(runner, /RELEASE_HEALTH_VERSION_MISMATCH/);
  assert.match(runner, /waitForPublicEdge/);
  const publicEdge = await source("scripts/lib/public-edge-health.mjs");
  assert.match(publicEdge, /body\.version !== expectedVersion/);
  assert.match(publicEdge, /PUBLIC_EDGE_VERSION_MISMATCH/);
  assert.match(runner, /TARGET_RELEASE_COMMIT_EVIDENCE_MISSING/);
  assert.match(dockerfile, /npm run test:deploy:raw/);
});

test("release version contract rejects a stale runtime APP_VERSION", () => {
  assert.throws(() => assertReleaseVersionConsistency({
    packageVersion: "3.8.12",
    appVersionSource: 'export const APP_VERSION = "3.8.1";\n',
  }), /LUMINA_RELEASE_VERSION_MISMATCH/);
});

test("release version contract rejects a stale README release candidate", () => {
  assert.throws(() => assertReleaseVersionConsistency({
    packageVersion: "3.8.26",
    appVersionSource: 'export const APP_VERSION = "3.8.26";\n',
    readmeSource: "# Lumina CRM\n\nCurrent release candidate: **v3.8.19**\n",
  }), /LUMINA_README_RELEASE_VERSION_MISMATCH/);
});

test("initialize follows the explicit first-install order", async () => {
  const { calls, operations } = releaseWorkflowDouble();
  const result = await runProductionReleaseWorkflow({ mode: "initialize", operations });
  assert.deepEqual(calls, [
    "resolve-target",
    "secret-preflight",
    "target-runtime-preflight",
    "prepare",
    "build",
    "candidate-env",
    "postgres",
    "db-bootstrap",
    "migration-verify",
    "release-health-baseline",
    "migration-may-have-changed",
    "migrate",
    "bootstrap-admin",
    "switch",
    "acceptance",
  ]);
  assert.equal(result.migrationMayHaveChanged, true);
  assert.equal(result.switched, true);
});

test("unsafe secret metadata stops initialize before image build and PostgreSQL", async () => {
  const { calls, operations } = releaseWorkflowDouble({ failAt: "secret-preflight" });
  await assert.rejects(
    runProductionReleaseWorkflow({ mode: "initialize", operations }),
    /failed at secret-preflight/,
  );
  assert.deepEqual(calls, ["resolve-target", "secret-preflight"]);
});

test("target runtime preflight failure stops before every side effect", async () => {
  const { calls, operations } = releaseWorkflowDouble({ failAt: "target-runtime-preflight" });
  await assert.rejects(
    () => runProductionReleaseWorkflow({ mode: "deploy", operations }),
    (error) => error instanceof ProductionReleaseWorkflowError
      && error.switched === false
      && error.migrationMayHaveChanged === false,
  );
  assert.deepEqual(calls, ["resolve-target", "secret-preflight", "target-runtime-preflight"]);
  for (const forbidden of ["prepare", "build", "candidate-env", "postgres", "migrate", "switch", "acceptance"]) {
    assert.equal(calls.includes(forbidden), false);
  }
  assert.equal(releaseFailureRollbackPlan({ switched: false, previousAccepted: {} }), null);
});

function runtimeContractFixture() {
  const invitationKey = "ab".repeat(32);
  return {
    web:{
      INVITATION_CREDENTIAL_ENCRYPTION_KEY:invitationKey,
      TURNSTILE_SECRET_KEY:"turnstile-".padEnd(40, "a"),
      ALTCHA_HMAC_SECRET:"altcha-".padEnd(40, "b"),
      LOGIN_THROTTLE_HASH_SECRET:"login-".padEnd(40, "c"),
      TRUSTED_DEVICE_HASH_SECRET:"trusted-".padEnd(40, "d"),
      TOTP_ENCRYPTION_KEY:"totp-".padEnd(40, "e"),
      OBJECT_STORAGE_SIGNING_SECRET:"objects-".padEnd(40, "f"),
    },
    worker:{ INVITATION_CREDENTIAL_ENCRYPTION_KEY:invitationKey },
    webStatus:{ valid:true,missing:[] },
    workerStatus:{ valid:true,missing:[] },
  };
}

test("target runtime contract fails closed before build for missing Web or Worker settings", () => {
  for (const boundary of ["web", "worker"]) {
    const fixture = runtimeContractFixture();
    fixture[boundary].INVITATION_CREDENTIAL_ENCRYPTION_KEY = "";
    fixture[`${boundary}Status`] = { valid:false,missing:["INVITATION_CREDENTIAL_ENCRYPTION_KEY"] };
    assert.throws(
      () => validateTargetRuntimeContract(fixture),
      (error) => error instanceof TargetRuntimeContractError
        && error.code === "TARGET_RUNTIME_SECRET_MISSING",
    );
  }
});

test("target invitation credential must be valid, matching, and independent", () => {
  const invalid = runtimeContractFixture();
  invalid.web.INVITATION_CREDENTIAL_ENCRYPTION_KEY = "not-a-key";
  assert.throws(() => validateTargetRuntimeContract(invalid), /TARGET_RUNTIME_ENVIRONMENT_INVALID/);

  const mismatch = runtimeContractFixture();
  mismatch.worker.INVITATION_CREDENTIAL_ENCRYPTION_KEY = "cd".repeat(32);
  assert.throws(() => validateTargetRuntimeContract(mismatch), /TARGET_RUNTIME_SECRET_MISMATCH/);

  const reused = runtimeContractFixture();
  reused.web.TOTP_ENCRYPTION_KEY = reused.web.INVITATION_CREDENTIAL_ENCRYPTION_KEY;
  assert.throws(() => validateTargetRuntimeContract(reused), /TARGET_RUNTIME_SECRET_NOT_INDEPENDENT/);
  assert.deepEqual(validateTargetRuntimeContract(runtimeContractFixture()), {
    status:"VALID",boundaries:["web", "worker"],
  });
});

test("exposes initialize through package scripts, controller help, and the runbook", async () => {
  const [packageText, controller, runbook] = await Promise.all([
    source("package.json"),
    source("scripts/deploy-production.mjs"),
    source("docs/DEPLOYMENT.md"),
  ]);
  const packageJson = JSON.parse(packageText);
  assert.equal(
    packageJson.scripts["deploy:production:initialize"],
    "node scripts/deploy-production.mjs initialize",
  );
  assert.equal(
    packageJson.scripts["deploy:production:initialize:detach"],
    "node scripts/deploy-production.mjs initialize --detach",
  );
  assert.match(controller, /npm run deploy:production:initialize/);
  assert.match(controller, /await start\("initialize"/);
  assert.match(runbook, /Initialization is explicit and is never inferred/);
});

test("initialize never reaches migration before db-bootstrap succeeds", async () => {
  const { calls, operations } = releaseWorkflowDouble({ failAt: "db-bootstrap" });
  await assert.rejects(
    () => runProductionReleaseWorkflow({ mode: "initialize", operations }),
    ProductionReleaseWorkflowError,
  );
  assert.equal(calls.includes("migrate"), false);
  assert.ok(calls.indexOf("postgres") < calls.indexOf("db-bootstrap"));
});

test("first initialize acceptance records explicit mode and null rollback images", () => {
  const request = {
    requestId: "12345678-1234-1234-1234-123456789abc",
    mode: "initialize",
  };
  const { target } = releaseWorkflowDouble();
  const accepted = createAcceptedRelease({
    deploymentId: "initialize-release",
    request,
    target,
    previousAccepted: null,
    acceptedAt: "2026-07-30T12:00:00.000Z",
  });
  assert.equal(accepted.mode, "initialize");
  assert.equal(accepted.requestId, request.requestId);
  assert.equal(accepted.rollbackCommit, null);
  assert.equal(accepted.rollbackVersion, null);
  assert.equal(accepted.rollbackImage, null);
  assert.equal(accepted.rollbackOperationsImage, null);
});

test("release mode gates fail closed before build or database work", () => {
  const work = [];
  assert.throws(
    () => assertReleaseModeAllowed({
      mode: "initialize",
      acceptedStateExists: true,
      acceptedRelease: { currentImage: "lumina-crm:accepted" },
    }),
    /last-success\.json already exists/,
  );
  assert.throws(
    () => assertReleaseModeAllowed({
      mode: "deploy",
      acceptedStateExists: false,
      acceptedRelease: null,
    }),
    /npm run deploy:production:initialize/,
  );
  assert.deepEqual(work, []);
});

test("ordinary deploy migrates but never runs either initialization bootstrap", async () => {
  const { calls, operations } = releaseWorkflowDouble();
  await runProductionReleaseWorkflow({ mode: "deploy", operations });
  assert.equal(calls.includes("db-bootstrap"), false);
  assert.equal(calls.includes("bootstrap-admin"), false);
  assert.ok(calls.indexOf("migration-verify") < calls.indexOf("migrate"));
  assert.ok(calls.indexOf("migrate") < calls.indexOf("switch"));
});

test("initialize failures retain forward-only migration and rollback semantics", async (t) => {
  const cases = [
    {
      name: "before db-bootstrap",
      failAt: "postgres",
      migrationMayHaveChanged: false,
      switched: false,
      rollback: null,
    },
    {
      name: "after db-bootstrap and before migrate",
      failAt: "migration-verify",
      migrationMayHaveChanged: false,
      switched: false,
      rollback: null,
    },
    {
      name: "after migrate and before switch",
      failAt: "bootstrap-admin",
      migrationMayHaveChanged: true,
      switched: false,
      rollback: null,
    },
    {
      name: "after switch",
      failAt: "acceptance",
      migrationMayHaveChanged: true,
      switched: true,
      rollback: {
        status: "UNAVAILABLE",
        reason: "No accepted application image exists",
      },
    },
  ];
  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      const { operations } = releaseWorkflowDouble({ failAt: scenario.failAt });
      await assert.rejects(
        () => runProductionReleaseWorkflow({ mode: "initialize", operations }),
        (error) => {
          assert.equal(error.migrationMayHaveChanged, scenario.migrationMayHaveChanged);
          assert.equal(error.switched, scenario.switched);
          assert.deepEqual(
            releaseFailureRollbackPlan({
              switched: error.switched,
              previousAccepted: null,
            }),
            scenario.rollback,
          );
          return true;
        },
      );
    });
  }
  assert.deepEqual(
    releaseFailureRollbackPlan({
      switched: true,
      previousAccepted: {
        currentImage: "lumina-crm:previous",
        operationsImage: "lumina-crm-ops:previous",
      },
    }),
    { status: "UNSAFE", reason: "SCHEMA_COMPATIBILITY_UNPROVEN" },
  );
});

test("an interrupted initialize cannot replay based on age; accepted release identity permits finalization only", async () => {
  const request = {
    requestId: "12345678-1234-1234-1234-123456789abc",
    mode: "initialize",
    requestedAt: "2026-07-30T11:00:00.000Z",
  };
  assert.throws(
    () => validatePendingRequestForRecovery({
      request,
      mode: "initialize",
      nowMs: Date.parse("2026-07-30T12:00:00.000Z"),
    }),
    /REQUEST_RECONCILIATION_REQUIRED/,
  );
  const first = releaseWorkflowDouble();
  await runProductionReleaseWorkflow({ mode: "initialize", operations: first.operations });

  const acceptedRelease = createAcceptedRelease({
    deploymentId: "accepted-before-interruption",
    request,
    target: first.target,
    previousAccepted: null,
    acceptedAt: "2026-07-30T12:00:00.000Z",
  });
  assert.equal(acceptedReleaseMatchesRequest({
    request,
    priorLatest: {
      requestId: request.requestId,
      targetImage: first.target.currentImage,
      applicationAccepted: false,
    },
    acceptedRelease,
  }), true);
});

test("deployment logs and JSON state redact every configured secret boundary", () => {
  const environment = `
ADMIN_PASSWORD=temporary-admin-password
DATABASE_ADMIN_URL=postgresql://postgres:superuser-password@postgres:5432/lumina_crm
CRM_APP_DB_PASSWORD=application-role-password
CRM_SYSTEM_DB_PASSWORD=system-role-password
CRM_WORKER_DB_PASSWORD=worker-role-password
CRM_MIGRATOR_DB_PASSWORD=migrator-role-password
CRM_BACKUP_DB_PASSWORD=backup-role-password
TURNSTILE_SECRET_KEY=turnstile-secret-value
EMAIL_DELIVERY_WEBHOOK_TOKEN=mail-delivery-token
EMAIL_DELIVERY_WEBHOOK_URL=https://mailer.example.test/delivery
INVITATION_CREDENTIAL_ENCRYPTION_KEY=invitation-credential-encryption-secret
BACKUP_ENCRYPTION_KEY=backup-encryption-key
`;
  const secrets = extractSensitiveEnvironmentValues(environment);
  const rawError = `command failed: ${secrets.join(" ")}`;
  const safeError = redactDeploymentSecrets(rawError, secrets);
  const acceptedState = createAcceptedRelease({
    deploymentId: "safe-state",
    request: {
      requestId: "12345678-1234-1234-1234-123456789abc",
      mode: "initialize",
    },
    target: releaseWorkflowDouble().target,
    previousAccepted: null,
    acceptedAt: "2026-07-30T12:00:00.000Z",
  });
  const stateJson = JSON.stringify({
    ...acceptedState,
    error: safeError,
    migrationMayHaveChanged: true,
  });
  for (const secret of secrets) {
    assert.equal(safeError.includes(secret), false);
    assert.equal(stateJson.includes(secret), false);
  }
  assert.match(safeError, /\[REDACTED\]/);
});

test("Web and Worker production email runtime ownership cannot drift", async () => {
  const [
    productionEnvironment,
    workerEnvironment,
    emailWorkerDeployEnvironment,
    compose,
    entrypoint,
    runtimeFixture,
    healthRoute,
    communicationRoute,
    runner,
    deploymentDocumentation,
  ] = await Promise.all([
    source("deploy/production.env.example"),
    source("deploy/worker.env.example"),
    source("deploy/email-worker-deploy.env.example"),
    source("compose.production.yml"),
    source("scripts/container-entrypoint.mjs"),
    source("scripts/test-compose-runtime-integration.ps1"),
    source("app/api/health/route.ts"),
    source("app/api/communications/route.ts"),
    source("scripts/deploy-production-runner.mjs"),
    source("docs/DEPLOYMENT.md"),
  ]);
  assert.doesNotMatch(deploymentDocumentation, /Web process neither reads|only active CRM consumer|rollback-only|Phase 3 removes the Web/);
  assert.match(deploymentDocumentation, /Web owns synchronous authentication-email delivery/);
  assert.deepEqual(EMAIL_DELIVERY_RUNTIME_KEYS, [
    "EMAIL_DELIVERY_WEBHOOK_URL",
    "EMAIL_DELIVERY_WEBHOOK_TOKEN",
  ]);
  for (const template of [productionEnvironment, workerEnvironment]) {
    for (const key of EMAIL_DELIVERY_RUNTIME_KEYS) {
      assert.match(template, new RegExp(`^${key}=$`, "m"));
    }
    assert.doesNotMatch(template, /^(?:RESEND_API_KEY|LUMINA_WEBHOOK_TOKEN)=/m);
  }
  for (const template of [productionEnvironment, workerEnvironment]) {
    assert.match(template, /^INVITATION_CREDENTIAL_ENCRYPTION_KEY=/m);
  }
  assert.doesNotMatch(emailWorkerDeployEnvironment, /^(?:EMAIL_DELIVERY_WEBHOOK_URL|EMAIL_DELIVERY_WEBHOOK_TOKEN|RESEND_API_KEY|LUMINA_WEBHOOK_TOKEN)=/m);
  assert.match(compose, /LUMINA_ENV_FILES: \/run\/secrets\/web_runtime_env/);
  assert.match(compose, /LUMINA_ENV_FILES: \/run\/secrets\/worker_runtime_env/);
  assert.match(compose, /web_runtime_env:[\s\S]+production\.env/);
  assert.match(compose, /worker_runtime_env:[\s\S]+worker\.env/);
  assert.match(entrypoint, /EMAIL_DELIVERY_RUNTIME_KEYS/);
  const webPreflight = entrypoint.slice(
    entrypoint.indexOf("function webPreflight"),
    entrypoint.indexOf("function workerPreflight"),
  );
  assert.match(webPreflight, /\.\.\.EMAIL_DELIVERY_RUNTIME_KEYS/);
  assert.match(entrypoint, /function workerPreflight\(\)[\s\S]+\.\.\.EMAIL_DELIVERY_RUNTIME_KEYS/);
  assert.equal((runtimeFixture.match(/EMAIL_DELIVERY_WEBHOOK_URL=https:\/\/mailer\.example\.test\/delivery/g) ?? []).length, 2);
  assert.equal((runtimeFixture.match(/EMAIL_DELIVERY_WEBHOOK_TOKEN=\$emailDeliveryToken/g) ?? []).length, 2);
  assert.equal((runtimeFixture.match(/INVITATION_CREDENTIAL_ENCRYPTION_KEY=\$invitationEncryptionKey/g) ?? []).length, 2);
  assert.match(healthRoute, /externallyHealthy:environment\.emailDeliveryExternallyHealthy/);
  assert.match(healthRoute, /configurationBoundary:"web-and-worker"/);
  assert.doesNotMatch(healthRoute, /fetch\([^)]*EMAIL_DELIVERY/);
  assert.doesNotMatch(communicationRoute, /configuredCommunicationDelivery|postCommunicationDelivery|EMAIL_DELIVERY_WEBHOOK/);
  assert.match(communicationRoute, /executeCommunicationCommand/);
  assert.doesNotMatch(communicationRoute, /console\.|logger\.|EMAIL_DELIVERY_WEBHOOK_(?:URL|TOKEN).*NextResponse/);
  assert.doesNotMatch(runner, /EMAIL_DELIVERY_WEBHOOK_(?:URL|TOKEN).*\["/);
});

test("requires the deployment user's exact rootless socket and enforced cgroup limits", () => {
  const uid = 1001;
  const dockerHost = expectedRootlessDockerHost(uid);
  assert.equal(dockerHost, "unix:///run/user/1001/docker.sock");
  assert.equal(assertRootlessDockerHost({ DOCKER_HOST: dockerHost }, uid), dockerHost);
  assert.throws(
    () => assertRootlessDockerHost({ DOCKER_HOST: "unix:///var/run/docker.sock" }, uid),
    /ROOTLESS_DOCKER_HOST_REQUIRED/,
  );
  assert.deepEqual(
    assertRootlessDockerInfo({
      securityOptions: JSON.stringify(["name=seccomp", "name=rootless", "name=cgroupns"]),
      cgroupDriver: "systemd",
      dockerRoot: LUMINA_ROOTLESS_DOCKER_DATA_ROOT,
    }),
    {
      rootless: true,
      cgroupDriver: "systemd",
      dockerRoot: LUMINA_ROOTLESS_DOCKER_DATA_ROOT,
    },
  );
  assert.throws(() => assertRootlessDockerInfo({
    securityOptions: "[]",
    cgroupDriver: "systemd",
    dockerRoot: LUMINA_ROOTLESS_DOCKER_DATA_ROOT,
  }), /ROOTLESS_DOCKER_REQUIRED/);
  assert.throws(() => assertRootlessDockerInfo({
    securityOptions: '["name=rootless"]',
    cgroupDriver: "none",
    dockerRoot: LUMINA_ROOTLESS_DOCKER_DATA_ROOT,
  }), /CGROUP_V2_SYSTEMD_REQUIRED/);
});

test("configured Git proxy is used by the first and only fetch before fast-forward", async () => {
  const configuredProxy = "http://proxy-user:proxy-password@127.0.0.1:20271";
  const messages = [];
  const { calls, commit, git } = sourceGitDouble();
  const result = await updateProductionSource({
    git,
    baseEnvironment: {
      SAFE_MARKER: "preserved",
      LUMINA_GIT_PROXY: configuredProxy,
      HTTP_PROXY: "http://inherited.invalid:1",
      HTTPS_PROXY: "http://inherited.invalid:2",
      ALL_PROXY: "socks5://inherited.invalid:3",
      http_proxy: "http://lowercase.invalid:4",
      https_proxy: "http://lowercase.invalid:5",
      all_proxy: "socks5://lowercase.invalid:6",
    },
    configuredProxy,
    allowedOrigins: new Set(["git@github.com:kewtgh/crm.git"]),
    onConfiguredProxy: () => messages.push("Git fetch is using the configured Git proxy"),
  });

  assert.equal(result, commit);
  const fetches = calls.filter(({ args }) => args[0] === "fetch");
  assert.equal(fetches.length, 1);
  assert.match(fetches[0].label, /configured Git proxy/);
  assert.doesNotMatch(fetches[0].label, /direct/i);
  assert.equal(fetches[0].options.environment.HTTP_PROXY, configuredProxy);
  assert.equal(fetches[0].options.environment.HTTPS_PROXY, configuredProxy);
  assert.equal(fetches[0].options.environment.SAFE_MARKER, "preserved");
  for (const key of [
    "LUMINA_GIT_PROXY",
    "ALL_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
  ]) {
    assert.equal(Object.hasOwn(fetches[0].options.environment, key), false);
  }
  assert.deepEqual(
    calls.find(({ args }) => args[0] === "merge")?.args,
    ["merge", "--ff-only", "origin/main"],
  );
  assert.equal(messages.join("\n").includes(configuredProxy), false);
});

test("unconfigured Git proxy performs one direct fetch without retry", async () => {
  let proxyAnnouncements = 0;
  const { calls, git } = sourceGitDouble();
  await updateProductionSource({
    git,
    baseEnvironment: {
      HTTP_PROXY: "http://inherited.invalid:1",
      HTTPS_PROXY: "http://inherited.invalid:2",
    },
    configuredProxy: "  ",
    allowedOrigins: new Set(["git@github.com:kewtgh/crm.git"]),
    onConfiguredProxy: () => { proxyAnnouncements += 1; },
  });

  const fetches = calls.filter(({ args }) => args[0] === "fetch");
  assert.equal(fetches.length, 1);
  assert.match(fetches[0].label, /directly/);
  assert.equal(proxyAnnouncements, 0);
  assert.equal(Object.hasOwn(fetches[0].options.environment, "HTTP_PROXY"), false);
  assert.equal(Object.hasOwn(fetches[0].options.environment, "HTTPS_PROXY"), false);
});

test("failed Git fetch is redacted and stops before worktree or deployment changes", async () => {
  const configuredProxy = "http://proxy-user:proxy-password@127.0.0.1:20271";
  const messages = [];
  const { calls, git } = sourceGitDouble({
    fetchError: new Error(`unable to reach ${configuredProxy}`),
  });
  await assert.rejects(
    () => updateProductionSource({
      git,
      baseEnvironment: { LUMINA_GIT_PROXY: configuredProxy },
      configuredProxy,
      allowedOrigins: new Set(["git@github.com:kewtgh/crm.git"]),
      onConfiguredProxy: () => messages.push("Git fetch is using the configured Git proxy"),
    }),
    (error) => {
      assert.match(error.message, /configured Git proxy failed; source update stopped/);
      assert.equal(error.message.includes(configuredProxy), false);
      return true;
    },
  );

  assert.deepEqual(calls.map(({ args }) => args[0]), [
    "branch",
    "remote",
    "status",
    "fetch",
  ]);
  assert.equal(calls.some(({ args }) => args.includes("config")), false);
  assert.equal(messages.join("\n").includes(configuredProxy), false);
});

test("Git proxy production contract is canonical, redacted, and container-isolated", async () => {
  const [
    runner,
    sourceUpdate,
    deploymentController,
    deployEnvironment,
    deploymentDocumentation,
    compose,
    dockerfile,
    productionEnvironment,
    workerEnvironment,
    migrationEnvironment,
    backupEnvironment,
    workflow,
    bootstrap,
  ] = await Promise.all([
    source("scripts/deploy-production-runner.mjs"),
    source("scripts/lib/git-source-update.mjs"),
    source("scripts/deploy-production.mjs"),
    source("deploy/deploy.env.example"),
    source("docs/DEPLOYMENT.md"),
    source("compose.production.yml"),
    source("Dockerfile"),
    source("deploy/production.env.example"),
    source("deploy/worker.env.example"),
    source("deploy/migration.env.example"),
    source("deploy/backup.env.example"),
    source("scripts/lib/production-deploy-workflow.mjs"),
    source("scripts/deploy-production-bootstrap.mjs"),
  ]);

  const productionContract = [
    runner,
    sourceUpdate,
    deploymentController,
    deployEnvironment,
    deploymentDocumentation,
  ].join("\n");
  assert.doesNotMatch(productionContract, /LUMINA_GIT_FALLBACK_PROXY/);
  assert.match(deployEnvironment, /^LUMINA_GIT_PROXY=http:\/\/127\.0\.0\.1:20271$/m);
  assert.match(runner, /configuredGitProxy \? \[configuredGitProxy\] : \[\]/);
  assert.match(runner, /"LUMINA_GIT_PROXY"/);
  assert.doesNotMatch(workflow, /operations\.updateSource/);
  assert.match(workflow, /const commit = targetCommit;[\s\S]+await operations\.buildImages\(target\);/);
  assert.match(bootstrap, /fetch[\s\S]+merge[\s\S]+spawnTargetController/);

  for (const containerInput of [
    compose,
    dockerfile,
    productionEnvironment,
    workerEnvironment,
    migrationEnvironment,
    backupEnvironment,
  ]) {
    assert.doesNotMatch(containerInput, /LUMINA_GIT_PROXY/);
  }
});

test("validates explicit remote and local backup retention and pairs object archives", () => {
  assert.equal(backupMode({}), "local-and-s3");
  assert.equal(backupMode({ BACKUP_MODE: "local" }), "local");
  assert.throws(() => backupMode({ BACKUP_MODE: "" }), /BACKUP_MODE_INVALID/);
  assert.equal(backupRetentionPolicy({ BACKUP_MODE: "local" }).localRetentionHours, 720);
  assert.deepEqual(backupRetentionPolicy({}), {
    remoteRetentionDays: 30,
    localRetentionHours: 48,
  });
  assert.deepEqual(backupRetentionPolicy({
    BACKUP_RETENTION_DAYS: "90",
    BACKUP_LOCAL_RETENTION_HOURS: "72",
  }), {
    remoteRetentionDays: 90,
    localRetentionHours: 72,
  });
  assert.throws(
    () => backupRetentionPolicy({ BACKUP_RETENTION_DAYS: "not-a-number" }),
    /BACKUP_RETENTION_DAYS/,
  );
  assert.throws(
    () => backupRetentionPolicy({ BACKUP_LOCAL_RETENTION_HOURS: "8" }),
    /BACKUP_LOCAL_RETENTION_HOURS/,
  );
  assert.equal(
    matchingEncryptedObjectsPath(path.resolve("/backups/lumina-crm-20260730T120000Z.dump.enc")),
    path.resolve("/backups/lumina-crm-20260730T120000Z.objects.tar.enc"),
  );
  assert.throws(
    () => matchingEncryptedObjectsPath("/backups/other.dump.enc"),
    /BACKUP_NAME_INVALID/,
  );
});

test("caps managed snapshots at three without evicting protected or legacy backups", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lumina-backup-policy-"));
  try {
    const identity = "1".repeat(32);
    await assert.rejects(verifyBackupStorage(root, identity), /BACKUP_STORAGE_MOUNT_NOT_VERIFIED/);
    await writeFile(path.join(root, ".lumina-crm-backup-storage"), identity);
    await verifyBackupStorage(root, identity);
    const names = ["20261001T000000Z", "20261102T000000Z", "20261130T000000Z"].map(stamp => `lumina-crm-${stamp}`);
    const legacy = path.join(root, "lumina-crm-20260901T000000Z.dump.enc");
    await writeFile(legacy, "legacy");
    for (const name of names) {
      const directory = path.join(root, name);
      await mkdir(directory);
      await writeFile(path.join(directory, `${name}.dump.enc`), "dump");
      await writeFile(path.join(directory, "BACKUP_COMPLETE"), JSON.stringify({ version: 1, name, databaseBytes: 4, objectsBytes: null }));
    }
    const protection = path.join(root, names[0], "PROTECTED");
    await writeFile(protection, "in use");
    const ready = await managedBackupSets(root);
    assert.deepEqual(backupSetsToRetire(ready, 720, Date.parse("2026-12-01")).map(set => set.name), [names[1]]);
    assert.throws(() => backupSetsToRetire(ready.map(set => ({ ...set, protected: true })), 720), /BACKUP_RETENTION_SLOTS_PROTECTED/);
    assert.equal(await resolveBackupFile(root, path.basename(legacy)), legacy);
    assert.equal(await resolveBackupFile(root), path.join(root, names[2], `${names[2]}.dump.enc`));
    await rm(path.join(root, names[2], "BACKUP_COMPLETE"));
    await assert.rejects(resolveBackupFile(root, `${names[2]}.dump.enc`), /BACKUP_SET_INCOMPLETE/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("uses v3.48.8 terminal receipts to release only superseded protected backups", async () => {
  const context = { cluster: "10001", database: "20001", volume: "fixture-volume", serverVersion: 180007 };
  const ids = [1, 2, 3, 4].map(index => `00000000-0000-4000-8000-00000000000${index}`);
  const files = ["100000", "110000", "110500", "120000", "130000"]
    .map(stamp => `lumina-crm-20261201T${stamp}Z.dump.enc`);
  const [transition, before, after, upgrade, fresh] = files.map((database, index) => ({ database,
    protected: index < 4, protection: { kind: "legacy" }, manifest: {}, identity: String(index).repeat(64) }));
  const commit = "1".repeat(40);
  const ops = `sha256:${"a".repeat(64)}`;
  const deployId = "20261201T100200Z-00000000";
  const state = { entrypoint: "bash", requestId: ids[0], deploymentId: deployId, stage: "accept", mode: "deploy",
    targetCommit: commit, targetOpsId: ops, preReleaseBackup: { mode: "local", result: "COMPLETE",
      validation: "authenticated-archives-only", file: files[0], operationsCommit: commit, operationsImageId: ops } };
  const deploy = { name: `request-${deployId}.json`, request: state,
    terminal: { ...state, stage: "finished", result: "SUCCESS", applicationAccepted: true,
      requestArchived: true, finalizationComplete: true, finishedAt: "2026-12-01T10:02:00Z" } };
  const maintenance = { entrypoint: "bash", stage: "verified", result: "SUCCESS", volume: context.volume,
    acceptedCommit: commit, targetCommit: commit, original: { ...context, database: 20001 }, snapshot: context };
  const repair = { name: `request-${ids[1]}.json`, request: { ...maintenance, mode: "postgres-collation-repair", requestId: ids[1],
    beforeBackup: files[1], beforeBackupId: null, afterBackup: files[2], afterBackupId: null, completedAt: "2026-12-01T11:10:00Z" } };
  const patch = { name: `request-${ids[2]}.json`, request: { ...maintenance, mode: "postgres-upgrade", requestId: ids[2],
    backup: files[3], backupId: null, completedAt: "2026-12-01T12:15:00Z" } };
  const proof = { name: `backup-restore-${ids[3]}.json`, restore: { ...context, protocol: 1, verificationId: ids[3],
    result: "FULL_RESTORE_VERIFIED", file: files[4], verifiedAt: "2026-12-01T13:05:00Z", identity: fresh.identity } };
  const evidence = { context, archives: [deploy, repair], restores: [], pending: false };
  const selected = (sets, data = evidence) => backupProtectionPlan(sets, data).map(entry => entry.file).sort();
  assert.deepEqual(selected([transition, before, after]), [files[0], files[1]]);
  assert.deepEqual(selected([transition, before, after], { ...evidence, pending: true }), []);
  assert.deepEqual(selected([transition, before, after], { ...evidence, evidenceUnavailable: true }), []);
  assert.deepEqual(selected([transition, before, after], { ...evidence, archives: [deploy,
    { ...repair, request: { ...repair.request, result: "FAILED_SERVICE_RESTORED" } }] }), []);
  assert.deepEqual(selected([transition, before, after], { ...evidence, archives: [deploy, repair, repair] }), []);
  assert.deepEqual(selected([transition, before, after], { ...evidence, context: { ...context, volume: "other-volume" } }), []);
  assert.deepEqual(selected([transition, before, { ...after, protection: { kind: "unrecognized" } }]), []);

  const withUpgrade = { ...evidence, archives: [deploy, repair, patch] };
  // Historical repair and transition can free slots before the old Operations writer runs.
  assert.deepEqual(selected([transition, after, upgrade], withUpgrade), [files[0], files[2]]);
  assert.deepEqual(selected([upgrade, fresh], { ...withUpgrade, restores: [proof] }), [files[3]]);
  for (const invalid of [{ ...proof.restore, serverVersion: 180006 }, { ...proof.restore, identity: "0".repeat(64) },
    { ...proof.restore, file: files[3], identity: upgrade.identity }]) {
    assert.deepEqual(selected([upgrade, fresh], { ...withUpgrade, restores: [{ ...proof, restore: invalid }] }), []);
  }
  const stillHeld = { ...upgrade, manifest: { backupSetId: ids[0] }, protection: { kind: "request", requestId: ids[2] } };
  assert.deepEqual(selected([stillHeld, fresh], { ...withUpgrade, restores: [proof] }), []);
  const boundPatch = { ...patch, request: { ...patch.request, backupId: ids[0] } };
  assert.deepEqual(selected([stillHeld, fresh], { ...withUpgrade, archives: [boundPatch], restores: [proof] }), [files[3]]);
  assert.deepEqual(selected([{ ...stillHeld, protected: false }, fresh], { ...withUpgrade, archives: [boundPatch], restores: [proof] }), []);
});

test("recognizes the old protection marker and a request-bound marker without admitting unknown pins", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumina-marker-"));
  const file = path.join(directory, "PROTECTED");
  const requestId = "00000000-0000-4000-8000-000000000001";
  const backupSetId = "00000000-0000-4000-8000-000000000002";
  try {
    const set = { directory, protected: true, manifest: {} };
    await writeFile(file, "Keep until maintenance and recovery validation are complete.\n");
    assert.deepEqual(await readBackupProtection(set), { kind: "legacy" });
    await writeFile(file, JSON.stringify({ version: 1, requestId, backupSetId }));
    assert.deepEqual(await readBackupProtection(set), { kind: "unrecognized" });
    set.manifest.backupSetId = backupSetId;
    assert.deepEqual(await readBackupProtection(set), { kind: "request", requestId });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("selects only old, unused, unprotected, exactly labeled Lumina images", () => {
  const image = (id, tag, created, labels = {}) => ({
    Id: `sha256:${id.repeat(64).slice(0, 64)}`,
    RepoTags: [tag],
    Created: created,
    Size: 100,
    Config: {
      Labels: {
        "com.lumina.crm.managed": "true",
        "com.lumina.crm.repository": "kewtgh/crm",
        "com.docker.compose.project": "lumina-crm",
        ...labels,
      },
    },
  });
  const sha = (character) => character.repeat(40);
  const protectedImage = image("a", `lumina-crm:${sha("a")}`, "2026-07-20T00:00:00Z");
  const newest = image("b", `lumina-crm:${sha("b")}`, "2026-07-29T00:00:00Z");
  const secondNewest = image("c", `lumina-crm-ops:${sha("c")}`, "2026-07-28T00:00:00Z");
  const removable = image("d", `lumina-crm:${sha("d")}`, "2026-07-01T00:00:00Z");
  const foreign = image("e", `lumina-crm:${sha("e")}`, "2026-07-01T00:00:00Z", {
    "com.lumina.crm.repository": "foreign/project",
  });
  const selected = selectLuminaImageCandidates(
    [protectedImage, newest, secondNewest, removable, foreign],
    {
      protectedTags: new Set(protectedImage.RepoTags),
      nowMs: Date.parse("2026-07-30T12:00:00Z"),
      minimumAgeMs: 7 * 24 * 60 * 60 * 1000,
      retain: 2,
    },
  );
  assert.deepEqual(selected.map((entry) => entry.Id), [removable.Id]);
});

test("Docker maintenance allowlist rejects host-global destructive commands", () => {
  assert.equal(assertAllowedDockerArguments(["info", "--format", "{{.DockerRootDir}}"]), true);
  assert.equal(assertAllowedDockerArguments(["info", "--format", "{{json .SecurityOptions}}"]), true);
  for (const args of [
    ["system", "prune", "-a"],
    ["image", "prune", "-a"],
    ["volume", "prune"],
    ["network", "prune"],
    ["container", "rm", "abcdef123456"],
    ["buildx", "--builder", "lumina-crm-buildkit", "prune", "--all"],
  ]) {
    assert.throws(
      () => assertAllowedDockerArguments(args),
      /Forbidden Docker command|outside the Lumina/,
    );
  }
});

test("verification build context includes only required documentation and CI contracts", async () => {
  const dockerIgnore = (await source(".dockerignore"))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  assert.equal(dockerIgnore.includes("docs"), false);
  assert.equal(dockerIgnore.includes("docs/*"), true);
  assert.equal(dockerIgnore.includes("!docs/DEPLOYMENT.md"), true);
  assert.deepEqual(
    dockerIgnore.filter((line) => line.startsWith("!docs/")),
    [
      "!docs/DEPLOYMENT.md",
      "!docs/IMPLEMENTATION_STATUS.md",
      "!docs/REVENUE_R5G_INTEGRATED_CLOSURE.md",
      "!docs/REVENUE_R5F_READ_UI_VERIFICATION.md",
    ],
  );
  assert.equal(dockerIgnore.includes(".github"), false);
  assert.deepEqual(
    dockerIgnore.filter((line) => line.includes(".github")),
    [
      ".github/*",
      "!.github/workflows/",
      ".github/workflows/*",
      "!.github/workflows/ci.yml",
    ],
  );
});

function secretMetadataDouble({ overrides = {}, realpaths = {}, missing = new Set() } = {}) {
  const calls = [];
  const directory = {
    uid: 0,
    gid: 1001,
    mode: 0o40750,
    isDirectory: () => true,
    isFile: () => false,
    isSymbolicLink: () => false,
  };
  const file = {
    uid: 0,
    gid: 1001,
    mode: 0o100644,
    isDirectory: () => false,
    isFile: () => true,
    isSymbolicLink: () => false,
  };
  return {
    calls,
    operations: {
      lstat(target) {
        calls.push(["lstat", target]);
        if (missing.has(target)) throw Object.assign(new Error("missing"), { code: "ENOENT" });
        return overrides[target] ?? (target.endsWith("lumina-crm") || target.endsWith("secrets")
          ? directory
          : file);
      },
      realpath(target) {
        calls.push(["realpath", target]);
        return realpaths[target] ?? target;
      },
      readFile() {
        throw new Error("secret contents must not be read by metadata preflight");
      },
    },
  };
}

test("production secret metadata preflight checks exact directories and all eight source files", () => {
  assert.deepEqual(LUMINA_REQUIRED_SECRET_SOURCE_FILES, [
    "production.env",
    "worker.env",
    "database-bootstrap.env",
    "migration.env",
    "bootstrap-admin.env",
    "backup.env",
    "restore.env",
    "postgres-superuser-password.txt",
  ]);
  const mock = secretMetadataDouble();
  const result = validateSecretSourceMetadata({
    configurationRoot: LUMINA_CONFIGURATION_ROOT,
    secretsRoot: LUMINA_SECRET_SOURCES_ROOT,
    expectedGroupId: 1001,
    operations: mock.operations,
  });
  assert.deepEqual(result.checkedFiles, LUMINA_REQUIRED_SECRET_SOURCE_FILES);
  assert.equal(mock.calls.filter(([operation]) => operation === "lstat").length, 10);
  assert.equal(mock.calls.filter(([operation]) => operation === "realpath").length, 10);
  assert.equal(mock.calls.some(([operation]) => operation === "readFile"), false);
  assert.throws(() => assertProductionSecretSources({
    environment: { LUMINA_SECRETS_DIR: "/tmp/not-production" },
    currentGroupId: 1001,
    operations: mock.operations,
  }), /NON_CANONICAL_PATH/);
});

test("production secret metadata preflight fails closed on unsafe directory or file metadata", () => {
  const firstSecret = `${LUMINA_SECRET_SOURCES_ROOT}/production.env`;
  const cases = [
    {
      overrides: { [LUMINA_CONFIGURATION_ROOT]: {
        uid: 0, gid: 1001, mode: 0o40750,
        isDirectory: () => true, isFile: () => false, isSymbolicLink: () => true,
      } },
      expected: /configuration-directory:NOT_REAL_DIRECTORY/,
    },
    {
      overrides: { [LUMINA_SECRET_SOURCES_ROOT]: {
        uid: 0, gid: 1002, mode: 0o40750,
        isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false,
      } },
      expected: /secrets-directory:OWNER_MISMATCH/,
    },
    {
      overrides: { [LUMINA_SECRET_SOURCES_ROOT]: {
        uid: 0, gid: 1001, mode: 0o40755,
        isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false,
      } },
      expected: /secrets-directory:MODE_MISMATCH/,
    },
    {
      overrides: { [firstSecret]: {
        uid: 0, gid: 1001, mode: 0o100644,
        isDirectory: () => false, isFile: () => true, isSymbolicLink: () => true,
      } },
      expected: /production\.env:NOT_REGULAR_FILE/,
    },
    {
      overrides: { [firstSecret]: {
        uid: 1001, gid: 1001, mode: 0o100644,
        isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false,
      } },
      expected: /production\.env:OWNER_MISMATCH/,
    },
    {
      overrides: { [firstSecret]: {
        uid: 0, gid: 1001, mode: 0o100640,
        isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false,
      } },
      expected: /production\.env:MODE_MISMATCH/,
    },
    {
      realpaths: { [firstSecret]: `${firstSecret}.redirected` },
      expected: /production\.env:REALPATH_MISMATCH/,
    },
    {
      missing: new Set([firstSecret]),
      expected: /production\.env:MISSING_OR_UNREADABLE/,
    },
  ];
  for (const { expected, ...options } of cases) {
    const mock = secretMetadataDouble(options);
    assert.throws(() => validateSecretSourceMetadata({
      configurationRoot: LUMINA_CONFIGURATION_ROOT,
      secretsRoot: LUMINA_SECRET_SOURCES_ROOT,
      expectedGroupId: 1001,
      operations: mock.operations,
    }), expected);
    assert.equal(mock.calls.some(([operation]) => operation === "readFile"), false);
  }
});

test("secret preflight, documentation, Compose sources, and runtime UID remain consistent", async () => {
  const [workflow, runner, compose, dockerfile, deployment] = await Promise.all([
    source("scripts/lib/production-deploy-workflow.mjs"),
    source("scripts/deploy-production-runner.mjs"),
    source("compose.production.yml"),
    source("Dockerfile"),
    source("docs/DEPLOYMENT.md"),
  ]);
  assert.match(
    workflow,
    /resolveTarget\(commit\)[\s\S]+preflightSecretSources\(\)[\s\S]+preflightTargetRuntimeContract\(\)[\s\S]+buildImages\(target\)[\s\S]+startPostgres\(candidateEnvironment\)/,
  );
  assert.match(runner, /preflightSecretSources,\s+preflightTargetRuntimeContract,\s+startPostgres,/);
  assert.equal((dockerfile.match(/USER 10001:10001/g) ?? []).length, 2);
  for (const name of LUMINA_REQUIRED_SECRET_SOURCE_FILES) {
    assert.equal(
      compose.includes(`file: \${LUMINA_SECRETS_DIR:-./deploy/secrets}/${name}`),
      true,
    );
  }
  assert.match(deployment, /root:lumina-crm` with exact\s+mode `0750`/);
  assert.match(deployment, /root:lumina-crm` with exact mode\s+`0644`/);
  assert.match(deployment, /fixed container UID\/GID `10001:10001`/);
  assert.match(deployment, /without\s+reading or printing secret contents/);
});

test("optional Docker proxy accepts only credential-free HTTP(S) URLs", () => {
  for (const parse of [parseDockerProxy, parseDockerBuildProxy]) {
    assert.equal(parse(undefined), "");
    assert.equal(parse("  "), "");
    assert.equal(parse("http://proxy.example.invalid:8080"), "http://proxy.example.invalid:8080");
    assert.equal(parse("https://proxy.example.invalid/build"), "https://proxy.example.invalid/build");
    for (const value of [
      "socks5://proxy.example.invalid:1080",
      "http://user@proxy.example.invalid",
      "http://user:password@proxy.example.invalid",
      "http://proxy.example.invalid?mode=build",
      "http://proxy.example.invalid#build",
      "proxy.example.invalid:8080",
    ]) assert.throws(() => parse(value), /LUMINA_DOCKER_PROXY_INVALID/);
  }
});

test("BuildKit builder proxy options are exact, allowlisted, and marker-safe", () => {
  const proxy = "http://proxy.example.invalid:8080";
  const direct = builderCreateArguments("");
  assert.equal(assertAllowedDockerArguments(direct), true);
  assert.deepEqual(direct.slice(8), [
    "--driver-opt", "network=host",
    "--driver-opt", "image=moby/buildkit:v0.35.2",
  ]);
  assert.equal(LUMINA_BUILDKIT_NETWORK_MODE, "host");

  const proxied = builderCreateArguments(proxy);
  assert.equal(assertAllowedDockerArguments(proxied), true);
  assert.deepEqual(proxied.slice(8), [
    "--driver-opt", "network=host",
    "--driver-opt", "image=moby/buildkit:v0.35.2",
    ...DOCKER_BUILD_PROXY_KEYS.flatMap((key) => [
      "--driver-opt", `env.${key}=${proxy}`,
    ]),
  ]);
  assert.throws(() => assertAllowedDockerArguments([
    ...proxied.slice(0, 9),
    "network=bridge",
    ...proxied.slice(10),
  ]), (error) => {
    assert.match(error.message, /outside the Lumina maintenance allowlist/);
    assert.doesNotMatch(error.message, /proxy\.example\.invalid|8080/);
    assert.match(error.message, /env\.HTTP_PROXY=\[REDACTED\]/);
    return true;
  });

  const fingerprint = "a".repeat(64);
  const proxyContract = dockerProxyMarkerContract(proxy);
  const marker = {
    owner: "kewtgh/crm",
    builder: "lumina-crm-buildkit",
    builderNetworkMode: "host",
    configSha256: fingerprint,
    dockerProxyEnabled: proxyContract.enabled,
    dockerProxySha256: proxyContract.sha256,
  };
  assert.equal(JSON.stringify(marker).includes(proxy), false);
  assert.equal(validateBuilderMarker(marker, { fingerprint, dockerProxy: proxy }), true);
  assert.throws(
    () => validateBuilderMarker(marker, { fingerprint, dockerProxy: "" }),
    /LUMINA_BUILDKIT_PROXY_CONFIGURATION_MISMATCH/,
  );
  assert.throws(() => validateBuilderMarker({
    owner: "kewtgh/crm",
    builder: "lumina-crm-buildkit",
    configSha256: fingerprint,
  }, { fingerprint, dockerProxy: "" }), /LUMINA_BUILDKIT_NETWORK_CONFIGURATION_MISMATCH/);
  assert.throws(() => validateBuilderMarker({
    ...marker,
    builderNetworkMode: "bridge",
  }, { fingerprint, dockerProxy: proxy }), /LUMINA_BUILDKIT_NETWORK_CONFIGURATION_MISMATCH/);
});

test("BuildKit inspect requires host networking and exact direct or proxied driver options", () => {
  const proxy = "http://proxy.example.invalid:8080";
  const direct = [
    "Name:          lumina-crm-buildkit",
    "Driver:        docker-container",
    "Driver Options: network=\"host\" image=\"moby/buildkit:v0.34.1\"",
  ].join("\n");
  const proxied = direct.replace('network="host"', [
    'network="host"',
    ...DOCKER_BUILD_PROXY_KEYS.map((key) => `env.${key}="${proxy}"`),
  ].join(" "));
  assert.equal(validateBuilderInspect(direct, ""), true);
  assert.equal(validateBuilderInspect(proxied, proxy), true);
  assert.equal(validateBuildxInspectContract(direct, {
    builderName: "lumina-crm-buildkit",
    dockerProxy: "",
  }), true);
  assert.equal(validateBuildxInspectContract(proxied, {
    builderName: "lumina-crm-buildkit",
    dockerProxy: proxy,
  }), true);
  for (const output of [
    direct.replace(' image="moby/buildkit:v0.34.1"', ''),
    direct.replace('image="moby/buildkit:v0.34.1"', 'image="moby/buildkit:latest"'),
    direct.replace('image="moby/buildkit:v0.34.1"', 'image="moby/buildkit:v0.32.0"'),
  ]) {
    assert.throws(() => validateBuilderInspect(output, ""), /LUMINA_BUILDKIT_IMAGE_CONFIGURATION_MISMATCH/);
    assert.throws(() => validateBuildxInspectContract(output, {
      builderName: "lumina-crm-buildkit",
      dockerProxy: "",
    }), /LUMINA_BUILDKIT_IMAGE_CONFIGURATION_MISMATCH/);
  }
  for (const output of [
    direct.replace('network="host"', 'network="bridge"'),
    direct.replace('network="host"', 'network="default"'),
    direct.replace(/^Driver Options:.*$/m, ""),
  ]) {
    assert.throws(
      () => validateBuilderInspect(output, ""),
      /LUMINA_BUILDKIT_NETWORK_CONFIGURATION_MISMATCH/,
    );
    assert.throws(() => validateBuildxInspectContract(output, {
      builderName: "lumina-crm-buildkit",
      dockerProxy: "",
    }), /LUMINA_BUILDKIT_NETWORK_CONFIGURATION_MISMATCH/);
  }
  assert.throws(
    () => validateBuilderInspect(direct, proxy),
    /LUMINA_BUILDKIT_PROXY_CONFIGURATION_MISMATCH/,
  );
  assert.throws(
    () => validateBuilderInspect(proxied, ""),
    /LUMINA_BUILDKIT_PROXY_CONFIGURATION_MISMATCH/,
  );
  assert.doesNotMatch(JSON.stringify({
    builderNetworkMode: "host",
    ...dockerProxyMarkerContract(proxy),
  }), /proxy\.example\.invalid|8080/);
});

test("only buildx builds receive the optional Docker proxy and value-free predefined args", async () => {
  const proxy = "http://proxy.example.invalid:8080";
  const inherited = {
    DOCKER_HOST: "unix:///run/user/1001/docker.sock",
    HTTP_PROXY: "http://inherited.example.invalid:9000",
    ALL_PROXY: "socks5://inherited.example.invalid:1080",
    LUMINA_DOCKER_PROXY: proxy,
    LUMINA_COMPOSE_PROJECT: "lumina-crm",
  };
  const direct = dockerBuildEnvironment(inherited, "");
  for (const key of [...DOCKER_BUILD_PROXY_KEYS, "ALL_PROXY", "all_proxy", "LUMINA_DOCKER_PROXY"]) {
    assert.equal(Object.hasOwn(direct, key), false);
  }
  const build = dockerBuildEnvironment(inherited, proxy);
  for (const key of DOCKER_BUILD_PROXY_KEYS) assert.equal(build[key], proxy);
  assert.equal(Object.hasOwn(build, "ALL_PROXY"), false);
  assert.equal(Object.hasOwn(build, "LUMINA_DOCKER_PROXY"), false);
  assert.deepEqual(dockerBuildProxyArguments(""), []);
  assert.deepEqual(dockerBuildProxyArguments(proxy), DOCKER_BUILD_PROXY_KEYS.flatMap((key) => [
    "--build-arg", key,
  ]));
  assert.equal(dockerBuildProxyArguments(proxy).some((argument) => argument.includes(proxy)), false);

  const [runner, gitSource, compose] = await Promise.all([
    source("scripts/deploy-production-runner.mjs"),
    source("scripts/lib/git-source-update.mjs"),
    source("compose.production.yml"),
  ]);
  assert.equal((runner.match(/"buildx", "build"/g) ?? []).length, 3);
  assert.equal((runner.match(/environment: buildEnvironment/g) ?? []).length, 3);
  assert.match(runner, /\.\.\.dockerBuildProxyArguments\(configuredDockerProxy\)/);
  assert.match(runner, /"LUMINA_GIT_PROXY", "LUMINA_DOCKER_PROXY"/);
  assert.match(gitSource, /environment\.HTTP_PROXY = proxy/);
  assert.doesNotMatch(gitSource, /LUMINA_DOCKER_PROXY/);
  assert.match(compose, /^\s+HTTP_PROXY: ""$/m);
  assert.match(compose, /^\s+HTTPS_PROXY: ""$/m);
  assert.match(compose, /^\s+http_proxy: ""$/m);
  assert.match(compose, /^\s+https_proxy: ""$/m);
  assert.doesNotMatch(compose, /LUMINA_DOCKER_PROXY/);
});

test("Docker proxy values are redacted from runner and maintenance error/state payloads", () => {
  const proxy = "http://proxy.example.invalid:8080/build";
  const encoded = encodeURIComponent(proxy);
  const runnerPayload = redactDeploymentSecrets(
    JSON.stringify({ error: `failed via ${proxy} and ${encoded}` }),
    [proxy],
  );
  const maintenancePayload = redactMaintenance(
    JSON.stringify({ error: `failed via ${proxy} and ${encoded}` }),
    new Set([proxy]),
  );
  for (const payload of [runnerPayload, maintenancePayload]) {
    assert.doesNotMatch(payload, /proxy\.example\.invalid|8080|%3A%2F%2F/);
    assert.match(payload, /\[REDACTED\]/);
  }
});

test("storage maintenance and all production units share one canonical Buildx namespace", async () => {
  assert.equal(LUMINA_DOCKER_CONFIG_ROOT, "/var/lib/lumina-crm/docker-config");
  assert.equal(LUMINA_BUILDX_CONFIG_ROOT, "/var/lib/lumina-crm/docker-config/buildx");

  const [deployUnit, prepareUnit, cacheCleanupUnit, cleanupUnit, maintenance, runner] = await Promise.all([
    source("deploy/systemd/lumina-crm-deploy.service"),
    source("deploy/systemd/lumina-crm-storage-prepare.service"),
    source("deploy/systemd/lumina-crm-build-cache-cleanup.service"),
    source("deploy/systemd/lumina-crm-storage-cleanup.service"),
    source("deploy/libexec/lumina-crm-storage-maintenance.mjs"),
    source("scripts/deploy-production-runner.mjs"),
  ]);
  for (const unit of [deployUnit, prepareUnit, cacheCleanupUnit, cleanupUnit]) {
    assert.match(unit, new RegExp(`^Environment=DOCKER_CONFIG=${LUMINA_DOCKER_CONFIG_ROOT}$`, "m"));
    assert.match(unit, new RegExp(`^Environment=BUILDX_CONFIG=${LUMINA_BUILDX_CONFIG_ROOT}$`, "m"));
    assert.match(unit, /UnsetEnvironment=.*DOCKER_CONTEXT/);
  }
  assert.doesNotMatch(maintenance, /const DOCKER_CONFIG_ROOT\s*=\s*`\$\{STATE_ROOT\}\/docker-config`/);
  assert.doesNotMatch(maintenance, /\/var\/lib\/lumina-crm\/storage-maintenance\/docker-config/);
  assert.match(
    maintenance,
    /"buildx", "inspect", LUMINA_BUILDER_NAME[\s\S]+?builderCreateArguments\(policy\.dockerProxy\)[\s\S]+?"buildx", "inspect", LUMINA_BUILDER_NAME/,
  );
  assert.match(
    runner,
    /"verify isolated Lumina builder"[\s\S]+?"buildx", "inspect", builder/,
  );
  assert.match(runner, /validateBuildxInspectContract[\s\S]+builderNetworkMode !== "host"/);
  assert.match(maintenance, /builderNetworkMode: LUMINA_BUILDKIT_NETWORK_MODE/);
  assert.match(runner, /createHash\("sha256"\)\.update\(configuredDockerProxy\)/);
  assert.doesNotMatch(maintenance, /builderNetworkMode:\s*policy\./);
  assert.match(cacheCleanupUnit, /storage-maintenance\.mjs cache-cleanup/);

  const environment = dockerEnvironment({
    DOCKER_HOST: "unix:///run/user/1001/docker.sock",
    HTTP_PROXY: "http://proxy.example.invalid",
    HOME: "/tmp/untrusted-home",
    DOCKER_CONTEXT: "desktop-linux",
  });
  assert.deepEqual(environment, {
    PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    DOCKER_CONFIG: LUMINA_DOCKER_CONFIG_ROOT,
    BUILDX_CONFIG: LUMINA_BUILDX_CONFIG_ROOT,
    DOCKER_HOST: "unix:///run/user/1001/docker.sock",
    LANG: "C.UTF-8",
  });
  const simulatedCalls = [
    { phase: "prepare-create", args: ["buildx", "create", "--name", "lumina-crm-buildkit"] },
    { phase: "prepare-post-create", args: ["buildx", "inspect", "lumina-crm-buildkit"] },
    { phase: "deploy-inspect", args: ["buildx", "inspect", "lumina-crm-buildkit"] },
  ].map((call) => ({ ...call, environment: dockerEnvironment({
    DOCKER_HOST: "unix:///run/user/1001/docker.sock",
  }) }));
  assert.equal(simulatedCalls.every((call) => (
    call.environment.DOCKER_CONFIG === LUMINA_DOCKER_CONFIG_ROOT
    && call.environment.BUILDX_CONFIG === LUMINA_BUILDX_CONFIG_ROOT
  )), true);
  assert.doesNotMatch(JSON.stringify(environment), /proxy|DOCKER_CONTEXT|\/run\/docker\.sock|\.docker/i);
  assert.throws(
    () => dockerEnvironment({
      DOCKER_HOST: "unix:///run/user/1001/docker.sock",
      DOCKER_CONFIG: "/tmp/other",
    }),
    /LUMINA_DOCKER_CONFIG_ENVIRONMENT_MISMATCH/,
  );
  assert.throws(
    () => dockerEnvironment({
      DOCKER_HOST: "unix:///run/user/1001/docker.sock",
      BUILDX_CONFIG: "",
    }),
    /LUMINA_DOCKER_CONFIG_ENVIRONMENT_MISMATCH/,
  );
  assert.throws(
    () => dockerEnvironment({ DOCKER_HOST: "unix:///run/docker.sock" }),
    /LUMINA_ROOTLESS_DOCKER_HOST_REQUIRED/,
  );
});

test("post-acceptance BuildKit cleanup is rootless, bounded, and non-fatal", async () => {
  const [runner, maintenance, postDeploymentCleanup] = await Promise.all([
    source("scripts/deploy-production-runner.mjs"),
    source("deploy/libexec/lumina-crm-storage-maintenance.mjs"),
    source("scripts/lib/post-deployment-cleanup.mjs"),
  ]);
  const prune = buildkitPruneArguments({
    cacheRetentionHours: 24,
    maximumCacheGb: 12,
    reservedCacheGb: 2,
    dockerMinimumAvailableBytes: 10 * 1024 ** 3,
  });
  assert.deepEqual(prune, [
    "buildx", "--builder", "lumina-crm-buildkit", "prune",
    "--filter", "until=24h",
    "--max-used-space", "12GB",
    "--reserved-space", "2GB",
    "--min-free-space", "10GB",
    "--force",
    "--verbose",
  ]);
  assert.equal(prune.includes("--all"), false);
  assert.match(runner, /async function requestCleanup[\s\S]+performPostDeploymentCleanup/);
  assert.match(postDeploymentCleanup, /"buildx", "--builder", LUMINA_BUILDER, "prune"[\s\S]+buildkitCacheMaxAge/);
  assert.match(runner, /allowFailure: true/);
  assert.match(maintenance, /mode === "cache-cleanup"[\s\S]+?cleanupBuildkitCache\(policy\)/);
  assert.doesNotMatch(runner, /\bsudo\b|docker system prune|volume prune|down -v/);
  assert.doesNotMatch(JSON.stringify(prune), /system|volume|network/);
});

function dockerConfigDirectoryDouble({
  canonicalExists = true,
  legacyExists = false,
  metadata = {},
  resolved = LUMINA_DOCKER_CONFIG_ROOT,
} = {}) {
  let created = false;
  const calls = [];
  const directoryMetadata = {
    uid: 1001,
    mode: 0o40700,
    isDirectory: () => true,
    isSymbolicLink: () => false,
    ...metadata,
  };
  const missing = () => Object.assign(new Error("missing"), { code: "ENOENT" });
  return {
    calls,
    operations: {
      lstat(target) {
        calls.push(["lstat", target]);
        if (target.includes("storage-maintenance")) {
          if (!legacyExists) throw missing();
          return { ...directoryMetadata };
        }
        if (!canonicalExists && !created) throw missing();
        return directoryMetadata;
      },
      mkdir(target, options) {
        calls.push(["mkdir", target, options]);
        created = true;
      },
      realpath(target) {
        calls.push(["realpath", target]);
        return resolved;
      },
    },
  };
}

test("canonical Docker configuration directory is created once and then fully revalidated", () => {
  const mock = dockerConfigDirectoryDouble({ canonicalExists: false });
  assert.equal(ensureCanonicalDockerConfigDirectory({
    currentUid: 1001,
    operations: mock.operations,
  }), LUMINA_DOCKER_CONFIG_ROOT);
  assert.deepEqual(mock.calls.filter(([operation]) => operation === "mkdir"), [[
    "mkdir",
    LUMINA_DOCKER_CONFIG_ROOT,
    { recursive: true, mode: 0o700 },
  ]]);
  assert.equal(
    mock.calls.filter(([operation, target]) => (
      operation === "lstat" && target === LUMINA_DOCKER_CONFIG_ROOT
    )).length,
    2,
  );
  assert.equal(mock.calls.some(([operation]) => ["rm", "copy", "rename"].includes(operation)), false);
});

test("an existing valid canonical Docker configuration directory is preserved", () => {
  const mock = dockerConfigDirectoryDouble();
  assert.equal(ensureCanonicalDockerConfigDirectory({
    currentUid: 1001,
    operations: mock.operations,
  }), LUMINA_DOCKER_CONFIG_ROOT);
  assert.equal(mock.calls.some(([operation]) => ["mkdir", "rm", "copy", "rename"].includes(operation)), false);
});

test("canonical Docker configuration directory rejects unsafe metadata without replacement", () => {
  for (const [options, expected] of [
    [{ metadata: { isSymbolicLink: () => true } }, /NOT_REAL_DIRECTORY/],
    [{ metadata: { isDirectory: () => false } }, /NOT_REAL_DIRECTORY/],
    [{ metadata: { uid: 1002 } }, /OWNER_INVALID/],
    [{ metadata: { mode: 0o40750 } }, /PERMISSIONS_INVALID/],
    [{ metadata: { mode: 0o40701 } }, /PERMISSIONS_INVALID/],
    [{ resolved: `${LUMINA_DOCKER_CONFIG_ROOT}-redirected` }, /REALPATH_MISMATCH/],
  ]) {
    const mock = dockerConfigDirectoryDouble(options);
    assert.throws(() => ensureCanonicalDockerConfigDirectory({
      currentUid: 1001,
      operations: mock.operations,
    }), expected);
    assert.equal(mock.calls.some(([operation]) => ["mkdir", "rm", "copy", "rename"].includes(operation)), false);
  }
});

test("legacy Buildx configuration path always fails closed without migration or deletion", () => {
  const mock = dockerConfigDirectoryDouble({ legacyExists: true });
  assert.throws(() => ensureCanonicalDockerConfigDirectory({
    currentUid: 1001,
    operations: mock.operations,
  }), /LEGACY_BUILDX_CONFIG_REQUIRES_REVIEW/);
  assert.equal(mock.calls.some(([operation]) => ["mkdir", "rm", "copy", "rename"].includes(operation)), false);
});

test("production units and provisioning never connect Lumina to rootful Docker", async () => {
  const [
    deployEnvironment,
    applicationUnit,
    deployUnit,
    backupUnit,
    restoreUnit,
    storagePrepareUnit,
    storageCacheCleanupUnit,
    storageCleanupUnit,
    diskUnit,
    storageMaintenance,
    provisioning,
    runner,
    daemonConfiguration,
  ] = await Promise.all([
    source("deploy/deploy.env.example"),
    source("deploy/systemd/lumina-crm.service"),
    source("deploy/systemd/lumina-crm-deploy.service"),
    source("deploy/systemd/lumina-crm-backup.service"),
    source("deploy/systemd/lumina-crm-restore-test.service"),
    source("deploy/systemd/lumina-crm-storage-prepare.service"),
    source("deploy/systemd/lumina-crm-build-cache-cleanup.service"),
    source("deploy/systemd/lumina-crm-storage-cleanup.service"),
    source("deploy/systemd/lumina-crm-disk-monitor.service"),
    source("deploy/libexec/lumina-crm-storage-maintenance.mjs"),
    source("deploy/scripts/provision-volumes.sh"),
    source("scripts/deploy-production-runner.mjs"),
    source("deploy/rootless-docker/daemon.json"),
  ]);
  assert.match(deployEnvironment, /DOCKER_HOST=unix:\/\/\/run\/user\/1001\/docker\.sock/);
  assert.match(deployEnvironment, /LUMINA_DOCKER_DATA_ROOT=\/var\/lib\/lumina-crm\/docker/);
  for (const unit of [
    applicationUnit,
    deployUnit,
    backupUnit,
    restoreUnit,
    storagePrepareUnit,
    storageCacheCleanupUnit,
    storageCleanupUnit,
  ]) {
    assert.doesNotMatch(unit, /Requires=docker\.service|After=docker\.service|\/run\/docker\.sock/);
    assert.doesNotMatch(unit, /ProtectHome=true/);
    assert.match(unit, /ProtectHome=read-only/);
    assert.match(unit, /EnvironmentFile=\/etc\/lumina-crm\/deploy\.env/);
  }
  for (const unit of [storagePrepareUnit, storageCacheCleanupUnit, storageCleanupUnit]) {
    assert.match(unit, /User=lumina-crm/);
    assert.doesNotMatch(unit, /User=root/);
  }
  assert.match(storageMaintenance, /LUMINA_ROOTLESS_DOCKER_REQUIRED/);
  assert.match(storageMaintenance, /LUMINA_ROOTLESS_CGROUP_V2_SYSTEMD_REQUIRED/);
  assert.match(provisioning, /Refusing to provision Lumina volumes through a rootful Docker daemon/);
  assert.match(runner, /assertRootlessDockerInfo/);
  assert.match(daemonConfiguration, /"data-root": "\/var\/lib\/lumina-crm\/docker"/);
  assert.match(diskUnit, /WorkingDirectory=\/opt\/lumina-crm\/source/);
  assert.doesNotMatch(diskUnit, /\/opt\/lumina-crm\/current/);
});

test("Compose, credentials, immutable images, and forward-only rollback remain bounded", async () => {
  const [
    compose,
    dockerfile,
    productionEnvironment,
    workerEnvironment,
    migrationEnvironment,
    backupEnvironment,
    runner,
    workflow,
    caddy,
    tunnel,
  ] = await Promise.all([
    source("compose.production.yml"),
    source("Dockerfile"),
    source("deploy/production.env.example"),
    source("deploy/worker.env.example"),
    source("deploy/migration.env.example"),
    source("deploy/backup.env.example"),
    source("scripts/deploy-production-runner.mjs"),
    source("scripts/lib/production-deploy-workflow.mjs"),
    source("deploy/caddy/Caddyfile"),
    source("deploy/cloudflare-tunnel/config.yml.example"),
  ]);
  assert.match(compose, /^name: \$\{LUMINA_COMPOSE_PROJECT:-lumina-crm\}$/m);
  assert.match(compose, /image: postgres:18\.7-trixie/);
  assert.match(compose, /internal: true/);
  assert.doesNotMatch(
    compose.match(/postgres:[\s\S]+?\n  web:/)?.[0] ?? "",
    /\n\s+ports:/,
  );
  assert.match(dockerfile, /USER 10001:10001/);
  const applicationStage = dockerfile.match(
    /FROM \$\{NODE_IMAGE\} AS application[\s\S]+?(?=\nFROM \$\{POSTGRES_IMAGE\} AS operations)/,
  )?.[0] ?? "";
  assert.doesNotMatch(applicationStage, /deploy-production|browser-qa|smoke-|release-gate/);
  assert.match(applicationStage, /scripts\/container-entrypoint\.mjs/);
  assert.match(applicationStage, /scripts\/lib\/worker-database\.mjs/);
  assert.doesNotMatch(
    productionEnvironment,
    /WORKER_DATABASE_URL|MIGRATION_DATABASE_URL|BACKUP_DATABASE_URL|DATABASE_ADMIN_URL/,
  );
  assert.doesNotMatch(
    workerEnvironment,
    /^DATABASE_URL=|SYSTEM_DATABASE_URL|MIGRATION_DATABASE_URL|BACKUP_DATABASE_URL/m,
  );
  assert.match(migrationEnvironment, /crm_migrator:.*@postgres:5432\/lumina_crm/);
  assert.match(backupEnvironment, /crm_backup:.*@postgres:5432\/lumina_crm/);
  assert.match(
    workflow,
    /await operations\.buildImages\(target\);[\s\S]+await operations\.migrate\(candidateEnvironment\);[\s\S]+await operations\.switchApplication\(candidateEnvironment\)/,
  );
  assert.match(
    runner,
    /recreate Web and Worker for the target release[\s\S]+--force-recreate[\s\S]+"web", "worker"/,
  );
  assert.match(
    runner,
    /force recreate Web and Worker at the previous release[\s\S]+--force-recreate[\s\S]+"web", "worker"/,
  );
  assert.match(runner, /database remains on the forward schema/);
  assert.match(caddy, /^http:\/\/127\.0\.0\.1:3211 \{/m);
  assert.match(caddy, /reverse_proxy 127\.0\.0\.1:3200/);
  assert.doesNotMatch(caddy, /Origin-Auth|ORIGIN_AUTH_SECRET/);
  assert.match(tunnel, /service: http:\/\/127\.0\.0\.1:3211/);
  assert.match(tunnel, /service: http_status:404/);
});

test("restore verification includes matching encrypted local objects without extracting them", async () => {
  const [backup, restore, backupEnvironment, restoreEnvironment] = await Promise.all([
    source("scripts/db-backup.mjs"),
    source("scripts/db-restore-test.mjs"),
    source("deploy/backup.env.example"),
    source("deploy/restore.env.example"),
  ]);
  assert.match(backup, /retention\.localRetentionHours/);
  assert.match(backup, /remoteRetentionDays/);
  assert.match(restore, /matchingEncryptedObjectsPath/);
  assert.match(restore, /RESTORE_MATCHING_OBJECT_BACKUP_NOT_FOUND/);
  assert.match(restore, /"--list"/);
  assert.doesNotMatch(restore, /"--extract"|-x[fv]?/);
  assert.match(backupEnvironment, /^BACKUP_MODE=local$/m);
  assert.match(backupEnvironment, /^BACKUP_LOCAL_RETENTION_HOURS=720$/m);
  assert.match(restoreEnvironment, /RESTORE_REQUIRE_LOCAL_OBJECTS=true/);
});
