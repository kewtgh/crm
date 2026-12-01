import path from "node:path";
import { lstat, mkdir, open, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { backupIdPattern, encryptedDatabasePattern } from "./backup-policy.mjs";

const sha = /^[a-f0-9]{40}$/;
const image = /^sha256:[a-f0-9]{64}$/;
const deploymentId = /^\d{8}T\d{6}Z-[a-f0-9]{8}$/;
const hexDigest = /^[a-f0-9]{64}$/;
const legacyMarker = "Keep until maintenance and recovery validation are complete.";

function time(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
    ? Date.parse(value) : NaN;
}

function backupTime(file) {
  if (!encryptedDatabasePattern.test(file ?? "")) return NaN;
  return time(file.slice(11, 27).replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, "$1-$2-$3T$4:$5:$6Z"));
}

function sameDatabase(left, right) {
  return left?.cluster === right.cluster && String(left.database) === String(right.database);
}

export async function readBackupProtection(set) {
  if (!set.protected) return null;
  const marker = path.join(set.directory, "PROTECTED");
  const info = await lstat(marker);
  if (!info.isFile() || info.size > 1024) return { kind: "unrecognized" };
  const contents = (await readFile(marker, "utf8")).trim();
  if (!set.manifest.backupSetId && contents === legacyMarker) return { kind: "legacy" };
  try {
    const data = JSON.parse(contents);
    if (data.version === 1 && backupIdPattern.test(data.requestId) && set.manifest.backupSetId === data.backupSetId) {
      return { kind: "request", requestId: data.requestId };
    }
  } catch { /* Preserve markers outside the managed contract. */ }
  return { kind: "unrecognized" };
}

function maintenanceAccepted(request, context) {
  return request.result === "SUCCESS" && request.stage === "verified" && request.volume === context.volume
    && request.acceptedCommit === request.targetCommit && sha.test(request.targetCommit)
    && sameDatabase(request.original, context) && sameDatabase(request.snapshot, context);
}

function transitionAccepted(request, terminal) {
  const backup = request.preReleaseBackup;
  return request.stage === "accept" && deploymentId.test(request.deploymentId)
    && sha.test(request.targetCommit) && image.test(request.targetOpsId)
    && backup?.operationsCommit === request.targetCommit && backup?.operationsImageId === request.targetOpsId
    && backup.mode === "local" && backup.result === "COMPLETE" && backup.validation === "authenticated-archives-only"
    && terminal?.mode === "deploy" && terminal.stage === "finished" && terminal.result === "SUCCESS"
    && terminal.applicationAccepted === true && terminal.finalizationComplete === true && terminal.requestArchived === true
    && terminal.deploymentId === request.deploymentId && terminal.requestId === request.requestId
    && terminal.targetCommit === request.targetCommit && terminal.targetOpsId === request.targetOpsId;
}

export function backupProtectionPlan(sets, evidence) {
  if (evidence.pending || evidence.evidenceUnavailable) return [];
  const { context } = evidence;
  const byFile = new Map(sets.map(set => [path.basename(set.database), set]));
  const claims = new Map();
  const register = (file, backupSetId, action, requestId, completedAt, verified) => {
    if (!byFile.has(file)) return;
    const known = claims.get(file) ?? [];
    known.push({ file, backupSetId, action, requestId, completedAt, verified });
    claims.set(file, known);
  };

  for (const { name, request, terminal } of evidence.archives) {
    if (request?.entrypoint !== "bash" || !backupIdPattern.test(request.requestId)) continue;
    if (request.mode === "deploy" && name === `request-${request.deploymentId}.json`) {
      register(request.preReleaseBackup?.file, request.preReleaseBackup?.backupSetId, "transition", request.requestId,
        time(terminal?.finishedAt), transitionAccepted(request, terminal));
    } else if (name === `request-${request.requestId}.json`) {
      const completedAt = time(request.completedAt);
      const verified = maintenanceAccepted(request, context);
      if (request.mode === "postgres-collation-repair") {
        const ordered = backupTime(request.afterBackup) > backupTime(request.beforeBackup);
        register(request.beforeBackup, request.beforeBackupId, "collation-before", request.requestId, completedAt, verified && ordered);
        register(request.afterBackup, request.afterBackupId, "collation-after", request.requestId, completedAt, verified && ordered);
      } else if (request.mode === "postgres-upgrade") {
        register(request.backup, request.backupId, "upgrade-before", request.requestId, completedAt,
          verified && context.serverVersion >= 180007);
      }
    }
  }

  const verifiedClaims = [...claims.entries()].flatMap(([file, known]) => {
    if (known.length !== 1) return [];
    const claim = known[0];
    const set = byFile.get(file);
    const createdAt = backupTime(file);
    if (!claim.verified || !(createdAt <= claim.completedAt) || (claim.backupSetId ?? undefined) !== set.manifest.backupSetId
      || (set.protected && (set.protection?.kind === "request"
        ? set.protection.requestId !== claim.requestId : set.protection?.kind !== "legacy"))) return [];
    return [{ ...claim, createdAt, set }];
  });
  const restoreProofs = evidence.restores.flatMap(({ name, restore }) => {
    if (!restore || name !== `backup-restore-${restore.verificationId}.json`
      || !backupIdPattern.test(restore.verificationId) || restore.protocol !== 1
      || restore.result !== "FULL_RESTORE_VERIFIED" || !sameDatabase(restore, context)
      || restore.volume !== context.volume || restore.serverVersion !== context.serverVersion) return [];
    const set = byFile.get(restore.file);
    const createdAt = backupTime(restore.file);
    if (!set || !hexDigest.test(restore.identity) || set.identity !== restore.identity || !(createdAt <= time(restore.verifiedAt))) return [];
    return [{ file: restore.file, createdAt, requestId: restore.verificationId, action: "restore-test" }];
  });
  const successors = [...verifiedClaims.filter(claim => ["collation-after", "upgrade-before"].includes(claim.action)), ...restoreProofs]
    .sort((a, b) => b.createdAt - a.createdAt);

  return verifiedClaims.flatMap(claim => {
    if (!claim.set.protected) return [];
    let successor;
    if (claim.action === "collation-before") {
      successor = verifiedClaims.find(other => other.action === "collation-after" && other.requestId === claim.requestId);
    } else {
      successor = successors.find(other => other.createdAt > claim.completedAt
        && (claim.action !== "upgrade-before" || other.action === "restore-test"));
    }
    return successor ? [{ file: claim.file, reason: claim.action, requestId: claim.requestId,
      replacement: successor.file, replacementProof: successor.requestId }] : [];
  });
}

async function syncPath(file) {
  const handle = await open(file, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

export async function releaseBackupProtection(root, set, decision) {
  const temporary = path.join(root, `.lumina-crm-protection-${randomUUID()}`);
  await mkdir(temporary, { mode: 0o700 });
  try {
    const manifest = path.join(temporary, "BACKUP_COMPLETE");
    const audit = { ...decision, approvedAt: new Date().toISOString() };
    await writeFile(manifest, JSON.stringify({ ...set.manifest, protectionDecision: audit }), { flag: "wx", mode: 0o600 });
    await syncPath(manifest);
    await rename(manifest, path.join(set.directory, "BACKUP_COMPLETE"));
    await syncPath(set.directory);
    await unlink(path.join(set.directory, "PROTECTED"));
    await syncPath(set.directory);
    return audit;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
