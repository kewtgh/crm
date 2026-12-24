import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { contractFromJson } from "@prisma/orm-postgres/static";
import contract from "../src/prisma/contract.json" with { type: "json" };

const require = createRequire(import.meta.url);
const manifest = require("../package.json");
const { packages } = require("../package-lock.json");

test("the CLI and PostgreSQL platform resolve once at the same stable version", () => {
  const version = "8.0.1";
  for (const name of ["prisma", ...["postgres", "framework", "family-sql", "target-postgres", "toolchain"]
    .map(part => "@prisma/orm-" + part)]) {
    assert.equal(manifest.dependencies[name] ?? manifest.devDependencies[name], version);
    const path = "node_modules/" + name;
    assert.deepEqual(Object.keys(packages).filter(key => key.endsWith(path)), [path]);
    assert.equal(packages[path].version, version);
    assert.equal(require("../" + path + "/package.json").version, version);
  }
  for (const path of Object.keys(packages)) {
    assert.doesNotMatch(path, /node_modules\/@prisma\/(?:client|adapter-pg|prisma7|engines)$/);
  }
  assert.doesNotMatch(Object.values(manifest.scripts).join("\n"), /prisma (?:generate|migrate|validate|format)\b/);
});

test("the PostgreSQL contract covers the full planning model and its mapped keys", () => {
  assert.ok(contractFromJson(contract));
  const { table, native_enum: enums } = contract.storage.namespaces.public.entries;
  const models = Object.keys(contract.domain.namespaces.public.models);
  const source = readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
  assert.deepEqual(models.sort(), Array.from(source.matchAll(/^model (\w+)/gm), m => m[1]).sort());
  assert.equal(models.length, 79);
  assert.equal(Object.keys(table).length, 79);
  assert.equal(Object.keys(enums).length, 58);
  assert.equal(Object.values(table).filter(t => t.primaryKey.columns.length === 2).length, 6);
  assert.deepEqual(table.person_tags.primaryKey.columns, ["personId", "tagId"]);
  assert.equal(table.people.columns.birthDate.dataType, "pg/date");
  assert.equal(table.people.columns.lastContactAt.dataType, "pg/timestamptz");
  assert.equal(table.workspaces.columns.settings.dataType, "pg/jsonb");
  assert.deepEqual(table.households.columns.budgetMin.typeParams, { precision: 18, scale: 2 });
});

test("the CLI tracer resolves patched tar and round trips a synthetic archive", async () => {
  const tracer = createRequire(require.resolve("@vercel/nft"));
  const loader = createRequire(tracer.resolve("@mapbox/node-pre-gyp"));
  const tar = loader("tar");
  assert.equal(packages["node_modules/tar"].version, "8.2.0");
  const temp = mkdtempSync(join(tmpdir(), "planning-archive-"));
  try {
    const file = join(temp, "test.tar.gz");
    const item = join(temp, "sample.txt");
    writeFileSync(item, "example");
    await tar.create({ cwd: temp, file, gzip: true }, ["sample.txt"]);
    rmSync(item);
    await tar.extract({ cwd: temp, file });
    assert.equal(readFileSync(item, "utf8"), "example");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
