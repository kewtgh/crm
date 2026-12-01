import { constants } from "node:fs";
import { access, lstat, readFile, readdir, statfs } from "node:fs/promises";
import path from "node:path";
import { encryptedDatabasePattern, managedBackupLimit, managedBackupSets, verifyBackupStorage } from "./lib/backup-policy.mjs";
import { backupProtectionPlan, readBackupProtection, releaseBackupProtection } from "./lib/backup-protection.mjs";

const print = (type, data) => process.stdout.write(`${type}=${JSON.stringify(data)}\n`);
let report;
try {
  const mode = process.argv[3];
  const root = process.env.BACKUP_LOCAL_ROOT?.trim();
  if (!root || !path.isAbsolute(root)) throw new Error("BACKUP_LOCAL_ROOT_MUST_BE_ABSOLUTE");
  await verifyBackupStorage(root);
  if (!(await lstat(root)).isDirectory()) throw new Error("BACKUP_STORAGE_NOT_READY");
  await access(root, constants.R_OK | constants.W_OK | constants.X_OK);
  const evidence = JSON.parse(await readFile("/run/lumina-backup-evidence.json", "utf8"));
  const { context, requiredSlots, minimumBytes } = evidence;
  if (!Number.isInteger(requiredSlots) || requiredSlots < 0 || requiredSlots > 2
    || !/^\d{1,18}$/.test(minimumBytes) || !/^\d+$/.test(context?.cluster)
    || !/^\d+$/.test(context.database) || !Number.isInteger(context.serverVersion)
    || typeof context.volume !== "string" || !Array.isArray(evidence.archives) || !Array.isArray(evidence.restores)) {
    throw new Error("BACKUP_MAINTENANCE_EVIDENCE_INVALID");
  }

  const sets = await managedBackupSets(root);
  for (const set of sets) set.protection = await readBackupProtection(set);
  const plan = backupProtectionPlan(sets, evidence);
  const fs = await statfs(root, { bigint: true });
  const freeBytes = fs.bavail * fs.bsize;
  const legacy = (await readdir(root, { withFileTypes: true }))
    .filter(entry => entry.isFile() && encryptedDatabasePattern.test(entry.name)).map(entry => entry.name).sort();
  const protectedCount = sets.filter(set => set.protected).length;
  report = { limit: managedBackupLimit, complete: sets.length, protected: protectedCount,
    rotatable: sets.length - protectedCount, requiredSlots, freeBytes: freeBytes.toString(), minimumBytes,
    sets: sets.map(set => ({ file: path.basename(set.database), protected: set.protected,
      protection: set.protection?.kind ?? null, requestId: set.protection?.requestId })),
    eligible: plan, pending: evidence.pending === true, evidenceUnavailable: evidence.evidenceUnavailable === true,
    legacyUnmanaged: legacy };

  if (mode === "reconcile") {
    if (evidence.pending) throw new Error("BACKUP_PROTECTION_PENDING_REQUEST");
    if (freeBytes < BigInt(minimumBytes)) throw new Error("BACKUP_STORAGE_INSUFFICIENT_SPACE");
    // If release would still be blocked, retain all protections and publish the plan for review.
    if (protectedCount - plan.length + requiredSlots > managedBackupLimit) throw new Error("BACKUP_RETENTION_SLOTS_PROTECTED");
    const byFile = new Map(sets.map(set => [path.basename(set.database), set]));
    for (const decision of plan) print("BACKUP_PROTECTION_RELEASED", await releaseBackupProtection(root, byFile.get(decision.file), decision));
    report.protected -= plan.length;
    report.rotatable += plan.length;
    for (const item of report.sets) {
      if (plan.some(decision => decision.file === item.file)) Object.assign(item, { protected: false, protection: null, requestId: undefined });
    }
  }
  if (requiredSlots && freeBytes < BigInt(minimumBytes)) throw new Error("BACKUP_STORAGE_INSUFFICIENT_SPACE");
  if (report.protected + requiredSlots > managedBackupLimit) throw new Error("BACKUP_RETENTION_SLOTS_PROTECTED");
  print("BACKUP_CAPACITY", { status: "READY", ...report });
} catch (error) {
  const code = /^(BACKUP_[A-Z_]+)$/.test(error.message) ? error.message : "BACKUP_STORAGE_NOT_READY";
  print("BACKUP_CAPACITY", { status: "BLOCKED", code, ...report });
  process.exitCode = 1;
}
