import path from "node:path";
import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";

const setPattern = /^lumina-crm-\d{8}T\d{6}Z$/;
export const encryptedDatabasePattern = /^lumina-crm-\d{8}T\d{6}Z\.dump\.enc$/;
export const backupIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const managedBackupLimit = 3;

export function backupMode(environment = process.env) {
  const mode = environment.BACKUP_MODE?.trim() ?? "local-and-s3";
  if (mode !== "local" && mode !== "local-and-s3") throw new Error("BACKUP_MODE_INVALID");
  return mode;
}

function boundedInteger(value, {
  name,
  minimum,
  maximum,
  fallback,
}) {
  const source = String(value ?? fallback).trim();
  if (!/^\d+$/.test(source)) {
    throw new Error(`${name}_MUST_BE_${minimum}_TO_${maximum}`);
  }
  const parsed = Number(source);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${name}_MUST_BE_${minimum}_TO_${maximum}`);
  }
  return parsed;
}

export function backupRetentionPolicy(environment = process.env) {
  const mode = backupMode(environment);
  return {
    remoteRetentionDays: mode === "local" ? null : boundedInteger(environment.BACKUP_RETENTION_DAYS, {
      name: "BACKUP_RETENTION_DAYS",
      minimum: 14,
      maximum: 365,
      fallback: 30,
    }),
    localRetentionHours: boundedInteger(environment.BACKUP_LOCAL_RETENTION_HOURS, {
      name: "BACKUP_LOCAL_RETENTION_HOURS",
      minimum: 24,
      maximum: 8760,
      fallback: mode === "local" ? 720 : 48,
    }),
  };
}

async function entryAt(file, options) {
  return lstat(file, options).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

export async function verifyBackupStorage(root, identity = process.env.BACKUP_STORAGE_ID) {
  if (identity === undefined) return;
  const marker = path.join(root, ".lumina-crm-backup-storage");
  if (!/^[a-f0-9]{32}$/.test(identity) || !(await entryAt(marker))?.isFile()
    || (await readFile(marker, "utf8")).trim() !== identity) throw new Error("BACKUP_STORAGE_MOUNT_NOT_VERIFIED");
}

export async function completedBackupSet(directory) {
  const name = path.basename(directory);
  const marker = path.join(directory, "BACKUP_COMPLETE");
  if (!setPattern.test(name) || !(await entryAt(directory))?.isDirectory()
    || !(await entryAt(marker))?.isFile()) throw new Error("BACKUP_SET_INCOMPLETE");
  const manifest = JSON.parse(await readFile(marker, "utf8"));
  const database = path.join(directory, `${name}.dump.enc`);
  const objects = matchingEncryptedObjectsPath(database);
  const allowed = ["BACKUP_COMPLETE", "PROTECTED", path.basename(database), path.basename(objects)];
  if ((await readdir(directory)).some(entry => !allowed.includes(entry))) throw new Error("BACKUP_SET_UNRECOGNIZED_FILES");
  const db = await entryAt(database, { bigint: true });
  const archive = await entryAt(objects, { bigint: true });
  if (manifest.name !== name || manifest.version !== 1 || !db?.isFile() || Number(db.size) !== manifest.databaseBytes
    || !(db.size > 0) || (manifest.objectsBytes === null ? archive !== null
      : (!archive?.isFile() || !(archive.size > 0) || Number(archive.size) !== manifest.objectsBytes))
    || (manifest.backupSetId !== undefined && !backupIdPattern.test(manifest.backupSetId))) {
    throw new Error("BACKUP_SET_INCOMPLETE");
  }
  const stamp = (entry) => entry ? [entry.dev, entry.ino, entry.size, entry.mtimeNs, entry.ctimeNs].join(":") : "-";
  const identity = createHash("sha256").update([name, manifest.backupSetId ?? "-", stamp(db), stamp(archive)].join("|")).digest("hex");
  return { name, directory, database, manifest, identity, protected: Boolean(await entryAt(path.join(directory, "PROTECTED"))) };
}

export async function managedBackupSets(root) {
  const entries = await readdir(root, { withFileTypes: true });
  return Promise.all(entries.filter(entry => setPattern.test(entry.name))
    .map(entry => completedBackupSet(path.join(root, entry.name))));
}

export function backupSetsToRetire(sets, localRetentionHours, now = Date.now()) {
  const excess = sets.length + 1 - managedBackupLimit;
  if (excess <= 0) return [];
  const oldest = sets.filter(set => !set.protected).sort((a, b) => a.name.localeCompare(b.name));
  if (oldest.length < excess) throw new Error("BACKUP_RETENTION_SLOTS_PROTECTED");
  const cutoff = new Date(now - localRetentionHours * 3600000).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const expired = oldest.findIndex(set => set.name.slice("lumina-crm-".length) >= cutoff);
  // Three is also the recovery floor. Age alone cannot evict any of the last three sets.
  const expiredCount = expired === -1 ? oldest.length : expired;
  const expiredVictims = Math.min(excess, expiredCount);
  return [...oldest.slice(0, expiredVictims), ...oldest.slice(expiredCount, expiredCount + excess - expiredVictims)];
}

export async function resolveBackupFile(root, filename) {
  if (filename) {
    if (!encryptedDatabasePattern.test(filename)) throw new Error("RESTORE_TEST_BACKUP_FILENAME_INVALID");
    const directory = path.join(root, filename.slice(0, -".dump.enc".length));
    if (await entryAt(directory)) return (await completedBackupSet(directory)).database;
    const legacy = path.join(root, filename);
    if ((await entryAt(legacy))?.isFile()) return legacy;
    throw new Error("RESTORE_TEST_BACKUP_NOT_FOUND");
  }
  const sets = await managedBackupSets(root);
  const legacy = (await readdir(root, { withFileTypes: true }))
    .filter(entry => entry.isFile() && encryptedDatabasePattern.test(entry.name));
  const names = [...new Set([...sets.map(set => path.basename(set.database)), ...legacy.map(entry => entry.name)])].sort();
  if (!names.length) throw new Error("RESTORE_TEST_BACKUP_NOT_FOUND");
  return resolveBackupFile(root, names.at(-1));
}

export function matchingEncryptedObjectsPath(encryptedDatabasePath) {
  const filename = path.basename(encryptedDatabasePath);
  const match = /^lumina-crm-(\d{8}T\d{6}Z)\.dump\.enc$/.exec(filename);
  if (!match) throw new Error("RESTORE_DATABASE_BACKUP_NAME_INVALID");
  return path.join(
    path.dirname(encryptedDatabasePath),
    `lumina-crm-${match[1]}.objects.tar.enc`,
  );
}
