// Run from the reviewed repository against a freshly exported candidate.
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {lstatSync, readFileSync, readdirSync} from "node:fs";
import {join, resolve} from "node:path";
import {schemaEvidence} from "./lib/deployment-schema.mjs";

const [, , ref, directory] = process.argv;
if (!/^[a-f0-9]{40}$/.test(ref) || !directory || process.argv.length !== 4) {
  throw new Error("Expected a full Git commit or tree ID and an empty-before-export snapshot directory");
}
const root = resolve(directory);
if (!lstatSync(root).isDirectory()) throw new Error("Expected an exported directory");
const files = new Map();
const listing = execFileSync("git", ["ls-tree", "-rz", ref], {maxBuffer: 16 * 1024 * 1024}).toString();
for (const entry of listing.split("\0").filter(Boolean)) {
  const match = /^100(?:644|755) blob ([\da-f]{40})\t(.+)$/s.exec(entry);
  if (!match) throw new Error("Unsupported Git entry in release");
  files.set(match[2], match[1]);
}
const count = files.size;
const rows = [];
function verify(prefix) {
  for (const entry of readdirSync(join(root, prefix), {withFileTypes:true})) {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) {
      verify(relative + "/");
      continue;
    }
    if (!entry.isFile() || !files.has(relative)) throw new Error("Unexpected file in snapshot");
    const bytes = readFileSync(join(root, relative));
    const blob = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    if (blob !== files.get(relative)) throw new Error(`Snapshot content differs from Git at ${relative}`);
    if (/^db\/migrations\/[^/]+\.sql$/.test(relative)) {
      rows.push({name:entry.name, checksum:createHash("sha256").update(bytes).digest("hex")});
    }
    files.delete(relative);
  }
}
verify("");
if (files.size || !rows.length) throw new Error("Incomplete snapshot");
console.log(JSON.stringify({ref, count, schema:schemaEvidence(rows)}));
