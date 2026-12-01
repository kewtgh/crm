import { spawnSync } from "node:child_process";

const imagePin = "postgres:18.7-trixie";

function docker(args) {
  const result = spawnSync("docker", args, { encoding: "utf8", timeout: 15_000, windowsHide: true });
  if (result.status !== 0) throw new Error("Could not inspect the local CRM Compose PostgreSQL service");
  return result.stdout.trim();
}

function query(id, database, sql) {
  return JSON.parse(docker(["exec", id, "sh", "-ec",
    'export PGPASSWORD="$POSTGRES_PASSWORD"; '
     + "export PGOPTIONS='-c default_transaction_read_only=on -c search_path=pg_catalog'; "
     + 'export PGDATABASE="$1" PGCONNECT_TIMEOUT=5; '
     + 'exec psql -qXAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -c "$2"',
    "sh", database, sql]));
}

function check() {
  const id = docker(["compose", "-f", "compose.postgres.yml", "ps", "--status", "running", "--quiet", "postgres"]);
  if (!/^[0-9a-f]{12,64}$/.test(id)) throw new Error("Start the local CRM Compose PostgreSQL service to inspect it");
  const [image, imageId, volume] = docker(["inspect", "--format",
    '{{.Config.Image}}|{{.Image}}|{{range .Mounts}}{{if and (eq .Type "volume") (eq .Destination "/var/lib/postgresql")}}{{.Name}}{{end}}{{end}}', id]).split("|");
  const runtime = docker(["exec", id, "sh", "-ec", '. /etc/os-release; printf "%s/%s " "$ID" "$VERSION_CODENAME"; getconf GNU_LIBC_VERSION']);
  const report = query(id, "lumina_crm", `
    SELECT jsonb_build_object('server', version(), 'versionNum',current_setting('server_version_num')::int,
      'databases',(SELECT jsonb_agg(jsonb_build_object('name',datname,'encoding',pg_encoding_to_char(encoding),
        'provider',datlocprovider,'locale',coalesce(datlocale,datcollate),'ctype',datctype,'connections',datallowconn,
        'recorded',datcollversion,'actual',pg_database_collation_actual_version(oid)) ORDER BY datname) FROM pg_database));
  `);
  console.log(`[db:check-local] ${report.server}`);
  console.log(`[db:check-local] image ${image} ${imageId}, ${runtime}, volume ${volume || "unverified"}`);
  let healthy = image === imagePin && report.versionNum === 180007 && runtime.startsWith("debian/trixie glibc ") && Boolean(volume);
  if (!healthy) console.error(`[db:check-local] Expected running ${imagePin} and the Compose PostgreSQL data volume.`);
  for (const db of report.databases) {
    const template0 = db.name === "template0" && !db.connections && db.recorded === null;
    const standard = ["template0", "template1", "postgres", "lumina_crm"].includes(db.name);
    const localeOk = !standard || (db.encoding === "UTF8" && db.provider === "c" &&
      db.locale === "en_US.utf8" && db.ctype === "en_US.utf8");
    const versionsOk = db.name === "template0" ? template0 :
      db.recorded === db.actual && db.connections && (!standard || db.actual !== null);
    const nameOk = /^[a-zA-Z0-9_.-]+$/.test(db.name);
    console.log(`[db:check-local] ${JSON.stringify(db)} ${localeOk && versionsOk && nameOk ? (template0 ? "TEMPLATE0_EXPECTED" : "OK") : "REVIEW_REQUIRED"}`);
    healthy &&= localeOk && versionsOk && nameOk;
    if (!db.connections || !nameOk) continue;
    const explicit = query(id, db.name, `
      WITH versions AS MATERIALIZED (
        SELECT format('%I.%I', n.nspname,c.collname) AS name, c.collversion AS recorded,
          pg_collation_actual_version(c.oid) AS actual
        FROM pg_collation c JOIN pg_namespace n ON n.oid=c.collnamespace
        WHERE c.collprovider <> 'd' AND c.collencoding IN (-1,pg_char_to_encoding(current_setting('server_encoding')))
      )
      SELECT coalesce(jsonb_agg(versions ORDER BY name),'[]') FROM versions WHERE recorded IS DISTINCT FROM actual;
    `);
    if (explicit.length) {
      console.error(`[db:check-local] ${JSON.stringify(db.name)} explicit collation drift ${JSON.stringify(explicit)}`);
      healthy = false;
    }
  }
  return healthy;
}

try {
  if (!check()) process.exitCode = 1;
} catch (error) {
  console.error(`[db:check-local] ${error.message}`);
  process.exitCode = 1;
}
if (process.exitCode) {
  console.error("[db:check-local] Preserve the existing volume. Verify a backup, work on a disposable clone, and review the collation procedure in docs/PRODUCTION_BASH_RELEASE.md before recreating or repairing anything.");
}
