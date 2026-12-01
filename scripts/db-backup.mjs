import { createReadStream } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  open,
  lstat,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { backupEncryptionKey, decryptBackup, encryptBackup } from "./lib/backup-crypto.mjs";
import {
  backupIdPattern, backupMode, backupRetentionPolicy, backupSetsToRetire, managedBackupSets, verifyBackupStorage,
} from "./lib/backup-policy.mjs";

const mode = backupMode();
const transition = process.env.BACKUP_TRANSITION_LOCAL_ONLY === "1";
if (transition && mode !== "local") throw new Error("BACKUP_TRANSITION_REQUIRES_EXPLICIT_LOCAL_MODE");
const protect = transition || process.env.BACKUP_PROTECT_SET === "1";
const protectionRequest = process.env.BACKUP_PROTECTION_REQUEST;
if (protectionRequest !== undefined && (!protect || !backupIdPattern.test(protectionRequest))) {
  throw new Error("BACKUP_PROTECTION_REQUEST_INVALID");
}
const backupSetId = protectionRequest === undefined ? undefined : randomUUID();
const required = ["BACKUP_DATABASE_URL", "BACKUP_LOCAL_ROOT", "BACKUP_ENCRYPTION_KEY"];
if (mode === "local-and-s3") required.push(
  "BACKUP_S3_ENDPOINT",
  "BACKUP_S3_REGION",
  "BACKUP_S3_BUCKET",
  "BACKUP_S3_ACCESS_KEY_ID",
  "BACKUP_S3_SECRET_ACCESS_KEY",
);
const missing = required.filter((key) => !process.env[key]?.trim());
if (missing.length) throw new Error(`Missing backup variables: ${missing.join(", ")}`);
const localRoot = path.resolve(process.env.BACKUP_LOCAL_ROOT);
if (!path.isAbsolute(process.env.BACKUP_LOCAL_ROOT)) {
  throw new Error("BACKUP_LOCAL_ROOT_MUST_BE_ABSOLUTE");
}
const retention = backupRetentionPolicy();
const encryptionKey = backupEncryptionKey();
const timestamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const setName = `lumina-crm-${timestamp}`;
const finalName = `${setName}.dump.enc`;
const finalDirectory = path.join(localRoot, setName);
const objectsFinalName = `${setName}.objects.tar.enc`;
const backupLocalObjects = /^(1|true|yes|on)$/i.test(process.env.BACKUP_LOCAL_OBJECTS ?? "false");
const objectsRoot = process.env.BACKUP_OBJECTS_ROOT?.trim();
if (backupLocalObjects && (!objectsRoot || !path.isAbsolute(objectsRoot))) {
  throw new Error("BACKUP_OBJECTS_ROOT_MUST_BE_ABSOLUTE_WHEN_LOCAL_OBJECT_BACKUP_IS_ENABLED");
}
function run(command, args, quiet = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", quiet ? "ignore" : "inherit", "inherit"],
      env: process.env,
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("exit", (code) => code === 0
      ? resolve()
      : reject(new Error(`${command} exited with ${code}`)));
  });
}

async function syncPath(file) {
  const handle = await open(file, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

async function notify(status, details) {
  const endpoint = process.env.BACKUP_NOTIFICATION_WEBHOOK_URL?.trim();
  if (!endpoint) return;
  await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(process.env.BACKUP_NOTIFICATION_WEBHOOK_TOKEN
        ? { authorization: `Bearer ${process.env.BACKUP_NOTIFICATION_WEBHOOK_TOKEN}` }
        : {}),
    },
    body: JSON.stringify({
      event: "lumina-postgresql-backup",
      status,
      checkedAt: new Date().toISOString(),
      ...details,
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

let temporaryRoot;
let staged;
try {
  await verifyBackupStorage(localRoot);
  await mkdir(localRoot, { recursive: true, mode: 0o700 });
  const retire = backupSetsToRetire(await managedBackupSets(localRoot), retention.localRetentionHours);
  for (const file of [finalDirectory, path.join(localRoot, finalName), path.join(localRoot, objectsFinalName)]) {
    const present = await lstat(file).catch(error => { if (error.code !== "ENOENT") throw error; });
    if (present) throw new Error("BACKUP_TIMESTAMP_ALREADY_EXISTS");
  }
  staged = await mkdtemp(path.join(localRoot, ".lumina-crm-incomplete-"));
  temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "lumina-crm-backup-"));
  const dumpPath = path.join(temporaryRoot, "database.dump");
  const objectsArchivePath = path.join(temporaryRoot, "objects.tar");
  const finalPath = path.join(staged, finalName);
  const objectsFinalPath = path.join(staged, objectsFinalName);
  await run(process.env.PG_DUMP_COMMAND || "pg_dump", [
    "--format=custom",
    "--compress=9",
    "--no-owner",
    "--no-acl",
    "--file",
    dumpPath,
    process.env.BACKUP_DATABASE_URL,
  ]);
  await encryptBackup(dumpPath, finalPath, encryptionKey);
  await syncPath(finalPath);
  const encrypted = await stat(finalPath);
  let objectsBytes = null;
  if (backupLocalObjects) {
    await run(process.env.TAR_COMMAND || "tar", ["--create", "--file", objectsArchivePath, "--directory", objectsRoot, "."]);
    await encryptBackup(objectsArchivePath, objectsFinalPath, encryptionKey);
    await syncPath(objectsFinalPath);
    objectsBytes = (await stat(objectsFinalPath)).size;
  }
  if (transition) {
    const check = path.join(temporaryRoot, "verified.dump");
    await decryptBackup(finalPath, check, encryptionKey);
    await run(process.env.PG_RESTORE_COMMAND || "pg_restore", ["--list", check], true);
    if (objectsBytes !== null) {
      const archive = path.join(temporaryRoot, "verified.tar");
      await decryptBackup(objectsFinalPath, archive, encryptionKey);
      await run(process.env.TAR_COMMAND || "tar", ["--list", "--file", archive], true);
    }
    process.stdout.write("BACKUP_TRANSITION_CHECK=authenticated-archives-only\n");
  }
  let objectKey;
  const datePrefix = `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}`;
  if (mode === "local-and-s3") {
    const { PutObjectCommand, S3Client } = await import("@aws-sdk/client-s3");
    const client = new S3Client({
      endpoint: process.env.BACKUP_S3_ENDPOINT,
      region: process.env.BACKUP_S3_REGION,
      forcePathStyle: /^(1|true|yes|on)$/i.test(process.env.BACKUP_S3_FORCE_PATH_STYLE ?? "true"),
      credentials: {
        accessKeyId: process.env.BACKUP_S3_ACCESS_KEY_ID,
        secretAccessKey: process.env.BACKUP_S3_SECRET_ACCESS_KEY,
      },
    });
    const upload = (key, file, size, format) => client.send(new PutObjectCommand({
      Bucket: process.env.BACKUP_S3_BUCKET,
      Key: key,
      Body: createReadStream(file),
      ContentLength: size,
      ContentType: "application/octet-stream",
      Metadata: { encryption: "aes-256-gcm", format },
    }));
    objectKey = `postgresql/${datePrefix}/${finalName}`;
    try {
      await upload(objectKey, finalPath, encrypted.size, "pg-dump-custom");
      if (objectsBytes !== null) await upload(`objects/${datePrefix}/${objectsFinalName}`, objectsFinalPath, objectsBytes, "tar");
    } finally { client.destroy(); }
  }

  const marker = path.join(staged, "BACKUP_COMPLETE");
  await writeFile(marker, JSON.stringify({ version: 1, name: setName, databaseBytes: encrypted.size, objectsBytes, backupSetId }), { flag: "wx", mode: 0o600 });
  await syncPath(marker);
  if (protect) {
    const protection = path.join(staged, "PROTECTED");
    const contents = backupSetId ? JSON.stringify({ version: 1, requestId: protectionRequest, backupSetId })
      : "Keep until maintenance and recovery validation are complete.\n";
    await writeFile(protection, contents, { flag: "wx", mode: 0o600 });
    await syncPath(protection);
  }
  await syncPath(staged);
  await verifyBackupStorage(localRoot);
  const retired = [];
  let published = false;
  try {
    for (const set of retire) {
      const holder = await mkdtemp(path.join(localRoot, ".lumina-crm-retired-"));
      const moved = path.join(holder, set.name);
      await rename(set.directory, moved);
      retired.push({ holder, moved, original: set.directory });
    }
    await rename(staged, finalDirectory);
    staged = undefined;
    published = true;
    await syncPath(localRoot);
  } catch (error) {
    for (const entry of retired.reverse()) await rename(entry.moved, entry.original);
    if (published) await rm(finalDirectory, { recursive: true });
    await syncPath(localRoot);
    throw error;
  }
  for (const { holder } of retired) {
    await rm(holder, { recursive: true }).catch(() => {
      process.stderr.write(`[db:backup] could not remove retired directory ${path.basename(holder)}.\n`);
    });
  }
  await notify("SUCCEEDED", {
    mode,
    objectKey,
    bytes: encrypted.size,
    objectsBytes,
    remoteRetentionDays: retention.remoteRetentionDays,
    localRetentionHours: retention.localRetentionHours,
  });
  process.stdout.write(
    `[db:backup] persisted encrypted ${mode} backup${objectsBytes !== null ? " with local objects" : ""} (${encrypted.size} database bytes).\n`,
  );
  process.stdout.write(`BACKUP_MODE=${mode}\n`);
  if (backupSetId) process.stdout.write(`BACKUP_SET_ID=${backupSetId}\n`);
  process.stdout.write(`BACKUP_FILE=${finalName}\n`);
} catch (error) {
  await notify("FAILED", {
    error: String(error instanceof Error ? error.message : error).slice(0, 500),
  });
  throw error;
} finally {
  if (staged) await rm(staged, { recursive: true, force: true });
  if (temporaryRoot) await rm(temporaryRoot, { recursive: true, force: true });
}
