import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import postgres from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import type { Contract } from "../src/prisma/contract.d.js";
import contract from "../src/prisma/contract.json" with { type: "json" };

const root = resolve(import.meta.dirname, "..");
const password = randomBytes(32).toString("hex");
const name = "test_planning_" + randomBytes(8).toString("hex");
const image = "postgres:18.7-trixie";
const docker = (...args: string[]) => execFileSync("docker", args, {
  encoding: "utf8", timeout: 30_000, env: { ...process.env, POSTGRES_PASSWORD: password },
}).trim();
assert(!process.env.DOCKER_HOST, "Use a local Docker context without DOCKER_HOST");
assert.match(docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}"),
  /^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/docker)/, "Local Docker socket required");

const temp = mkdtempSync(join(root, ".planning-test-"));
let container = "";
try {
  // Isolate the generated migration graph, including refs and snapshots.
  for (const path of ["prisma.config.ts", "prisma/schema.prisma", "src/prisma"]) {
    cpSync(join(root, path), join(temp, path), { recursive: true });
  }
  container = docker("run", "--rm", "--detach", "--pull=never", "--name", name,
    "--tmpfs", "/var/lib/postgresql:rw,noexec,nosuid,size=512m", "-p", "127.0.0.1::5432",
    "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_DB=" + name, image);
  assert.match(container, /^[a-f0-9]{64}$/);
  const port = docker("port", container, "5432/tcp").match(/^127\.0\.0\.1:(\d+)$/)?.[1];
  assert(port);
  const url = "postgresql://postgres:" + password + "@127.0.0.1:" + port + "/" + name;
  function cli(...args: string[]) {
    const result = spawnSync(process.execPath, [join(root, "node_modules/prisma/dist/prisma.js"), ...args], {
      cwd: temp, timeout: 55000, encoding: "utf8",
      env: { ...process.env, CI: "true", DO_NOT_TRACK: "1", PLANNING_TEST_DATABASE_URL: url },
    });
    if (result.status !== 0) {
      const message = [result.error, result.stdout, result.stderr].join("\n").replaceAll(password, "[redacted]");
      throw new Error(args.join(" ") + "\n" + message.slice(-1600));
    }
    console.log("PASS", ...args);
  }
  cli("migration", "plan", "--from", "@empty", "--name", "planning");
  for (let i = 0; i < 30; i++) {
    if (spawnSync("docker", ["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", name]).status === 0) break;
    await delay(500);
  }
  const sql = new Client({ connectionString: url });
  await sql.connect();
  try {
    const { rows: [identity] } = await sql.query("select current_database() as db, current_setting('server_version_num') as version");
    assert.equal(identity.db, name);
    assert.equal(identity.version, "180007");
    cli("db", "migrate", "--no-advance-ref");
    cli("db", "verify");
    const ddl = readFileSync(join(root, "prisma/migrations/0001_domain_constraints.sql"), "utf8");
    await sql.query(ddl);
    assert.equal((await sql.query(`
      select CURRENT_TIMESTAMP = now() and ARRAY[]::text[] = '{}'::text[]
        and ARRAY[]::"AiRunPurpose"[] = '{}'::"AiRunPurpose"[]
        and 1 = '1'::numeric(12,3) as equivalent`)).rows[0].equivalent, true);
    const { rows: [stats] } = await sql.query(`
      select (select count(*)::int from pg_tables where schemaname='public') as tables,
        (select count(*)::int from pg_type where typnamespace='public'::regnamespace and typtype='e') as enums,
        count(*) filter(where contype='p' and cardinality(conkey)>1)::int as composite,
        count(*) filter(where contype='f')::int as foreign_keys,
        (select count(*)::int from pg_extension where extname in ('unaccent','pg_trgm','btree_gist')) as extensions
      from pg_constraint where connamespace='public'::regnamespace`);
    assert.deepEqual(stats, { tables: 79, enums: 58, composite: 6, foreign_keys: 237, extensions: 3 });
    console.log("PASS planning SQL", stats);
    const db = postgres({ contract: contractFromJson<Contract>(contract), url });
    try {
      const orm = db.orm.public;
      const workspace = await orm.Workspace.create({ name: "Example", slug: "synthetic", settings: { example: true } });
      assert.equal(workspace.status, "ACTIVE");
      assert.deepEqual(workspace.settings, { example: true });
      const workspaceId = workspace.id;
      const person = await orm.Person.create({
        workspaceId, displayName: "Example", normalizedName: "example", birthDate: "2012-02-29",
        lastContactAt: new Date("2024-02-29T23:59:59.123Z"),
      });
      assert.equal(person.birthDate, "2012-02-29");
      assert.equal(person.lastContactAt?.toISOString(), "2024-02-29T23:59:59.123Z");
      const { rows: [family] } = await sql.query(`
        insert into households (id, "workspaceId", name, "budgetMin", "updatedAt")
        values (gen_random_uuid(), $1, 'Example', 9007199254740993.25, now()) returning id`, [workspaceId]);
      const household = await orm.Household.where({ id: family.id }).first();
      assert.equal(household?.budgetMin?.toFixed(2), "9007199254740993.25");
      const tag = await orm.Tag.create({ workspaceId, name: "Planning" });
      const link = { workspaceId, personId: person.id, tagId: tag.id };
      await orm.PersonTag.create(link);
      assert.deepEqual(await orm.PersonTag.where(link).first(), link);
      assert.deepEqual((await orm.Household.where({ id: family.id }).first())?.targetCountries, []);
      await assert.rejects(sql.query('insert into person_tags select * from person_tags'), { code: "23505" });
      await assert.rejects(sql.query('update person_tags set "tagId"=gen_random_uuid()'), { code: "23503" });
      await assert.rejects(sql.query('update households set "budgetMin"=-1'), { code: "23514" });
      cli("db", "migrate", "--no-advance-ref");
      const saved = await orm.Person.where({ id: person.id }).first();
      assert.equal(saved?.birthDate, "2012-02-29");
      assert.equal((await sql.query("select count(*)::int n from people")).rows[0].n, 1);
      console.log("PASS ORM writes, dates, decimal, JSON, keys, constraints and migration replay");
    } finally {
      await db.close();
    }
  } finally {
    await sql.end();
  }
} finally {
  try {
    if (/^[a-f0-9]{64}$/.test(container)) docker("stop", "--time", "3", container);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
