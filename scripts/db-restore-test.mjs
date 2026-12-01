import { access, mkdtemp, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { decryptBackup } from "./lib/backup-crypto.mjs";
import { completedBackupSet, matchingEncryptedObjectsPath, resolveBackupFile, verifyBackupStorage } from "./lib/backup-policy.mjs";

async function resolveEncryptedPath() {
  const inContainer = path.basename(process.argv[1] ?? "") === "container-entrypoint.mjs";
  if (!inContainer && process.argv[2]) return path.resolve(process.argv[2]);
  const localRoot = process.env.BACKUP_LOCAL_ROOT?.trim();
  if (!localRoot || !path.isAbsolute(localRoot)) {
    throw new Error(
      "Usage: npm run db:restore:test -- <encrypted-backup-file> "
      + "or configure absolute BACKUP_LOCAL_ROOT",
    );
  }
  await verifyBackupStorage(localRoot);
  return resolveBackupFile(localRoot, inContainer ? process.argv[3] : undefined);
}

const encryptedPath = await resolveEncryptedPath();
const filename = path.basename(encryptedPath);
const directory = path.dirname(encryptedPath);
const managed = path.basename(directory) === filename.slice(0, -".dump.enc".length);
const backupIdentity = managed ? (await completedBackupSet(directory)).identity : null;
const adminUrl = process.env.RESTORE_DATABASE_ADMIN_URL?.trim()
  || process.env.DATABASE_ADMIN_URL?.trim();
if (!adminUrl) throw new Error("RESTORE_DATABASE_ADMIN_URL_OR_DATABASE_ADMIN_URL_REQUIRED");
const encryptedObjectsPath = matchingEncryptedObjectsPath(encryptedPath);
const requireLocalObjects = /^(1|true|yes|on)$/i.test(
  process.env.RESTORE_REQUIRE_LOCAL_OBJECTS ?? "false",
);
const verifyLocalObjects = await access(encryptedObjectsPath)
  .then(() => true)
  .catch(() => false);
if (requireLocalObjects && !verifyLocalObjects) {
  throw new Error("RESTORE_MATCHING_OBJECT_BACKUP_NOT_FOUND");
}
const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "lumina-crm-restore-"));
const dumpPath = path.join(temporaryRoot, "database.dump");
const objectsArchivePath = path.join(temporaryRoot, "objects.tar");
const databaseName = `lumina_restore_${Date.now()}_${process.pid}`;
if (!/^lumina_restore_\d+_\d+$/.test(databaseName)) throw new Error("RESTORE_DATABASE_NAME_INVALID");
const admin = new pg.Client({ connectionString: adminUrl, application_name: "lumina-restore-test" });
let adminConnected = false;
let restoreDatabaseCreated = false;

function run(command, args, { quiet = false } = {}) {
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

try {
  await decryptBackup(encryptedPath, dumpPath);
  await admin.connect();
  adminConnected = true;
  const expectedCluster = process.env.RESTORE_EXPECTED_CLUSTER;
  if (expectedCluster !== undefined) {
    const cluster = await admin.query("select (pg_control_system()).system_identifier::text as id");
    if (!/^\d+$/.test(expectedCluster) || cluster.rows[0]?.id !== expectedCluster) {
      throw new Error("RESTORE_CLUSTER_IDENTITY_MISMATCH");
    }
  }
  await admin.query(`create database "${databaseName}"`);
  restoreDatabaseCreated = true;
  const restoreUrl = new URL(adminUrl);
  restoreUrl.pathname = `/${databaseName}`;
  await run(process.env.PG_RESTORE_COMMAND || "pg_restore", [
    "--exit-on-error",
    "--no-owner",
    "--no-acl",
    "--dbname",
    restoreUrl.toString(),
    dumpPath,
  ]);
  if (verifyLocalObjects) {
    await decryptBackup(encryptedObjectsPath, objectsArchivePath);
    await run(process.env.TAR_COMMAND || "tar", [
      "--list",
      "--file",
      objectsArchivePath,
    ], { quiet: true });
  }
  const restored = new pg.Client({
    connectionString: restoreUrl.toString(),
    application_name: "lumina-restore-verification",
  });
  await restored.connect();
  try {
    const verification = await restored.query(
      `select
        to_regclass('app_auth.accounts') is not null as auth_ready,
        to_regclass('public.workspaces') is not null as crm_ready,
        (select count(*) from app_meta.schema_migrations) > 0 as migrations_ready`,
    );
    if (!verification.rows[0]?.auth_ready
      || !verification.rows[0]?.crm_ready
      || !verification.rows[0]?.migrations_ready) {
      throw new Error("RESTORE_VERIFICATION_FAILED");
    }
  } finally {
    await restored.end();
  }
  await admin.query(`drop database if exists "${databaseName}"`);
  restoreDatabaseCreated = false;
  if (backupIdentity) {
    if ((await completedBackupSet(directory)).identity !== backupIdentity) throw new Error("RESTORE_BACKUP_IDENTITY_CHANGED");
    process.stdout.write(`BACKUP_RESTORE_RECEIPT=${JSON.stringify({ file: filename, identity: backupIdentity })}\n`);
  }
  process.stdout.write(
    `[db:restore:test] verified encrypted database backup in ${databaseName}`
    + `${verifyLocalObjects ? " and its matching local-object archive" : ""}.\n`,
  );
} finally {
  if (adminConnected && restoreDatabaseCreated) {
    await admin.query(
      "select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()",
      [databaseName],
    ).catch(() => undefined);
    await admin.query(`drop database if exists "${databaseName}"`).catch(() => undefined);
  }
  if (adminConnected) await admin.end().catch(() => undefined);
  await rm(temporaryRoot, { recursive: true, force: true });
}
