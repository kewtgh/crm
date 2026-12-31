import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const data = name => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
export const nodeGroups = data("node-groups.json");
export const dbEntries = data("db-entries.json");
export const inventory = data("inventory.json");
// Each edge is a caller or a fixture reference, never proof of execution.
export function describeFile(file,callers){
  const fixture=/fixtures|helpers|test-product-economics-fixture/.test(file);
  const history=/phase9|v334|compat|upgrade|migration-0/.test(file);
  const type=fixture?"fixture":/qa-|browser/.test(file)?"browser":/backup|restore|cleanup|maintenance/.test(file)?"recovery":
    /postgres|postgre|phase10/.test(file)?"PostgreSQL":/worker/.test(file)?"Worker":/deploy|production|host-|compose/.test(file)?"deployment":"contract";
  const mode=fixture?"support":history?"historical":file.includes(".test.mjs")&&!callers.length?"standalone":
    callers.length?"referenced":"special environment";
  return {file,callers,type,mode};
}
export const hostOnly = ["tests/host-cross-commit.test.mjs","tests/compose-capabilities-integration.test.mjs"];
export const mail = "infrastructure/email-delivery-worker";
export const planning = "planning-source/education-intelligent-crm-planning-v1";
// Retain separately runnable suites with historical expectations. They must never
// be silently treated as passing current-schema tests.
export const retained = Object.keys(inventory).filter(key=>key.endsWith(".test.mjs") && !inventory[key].length);
export const governance = ["tests/verification.test.mjs","tests/browser-gate.test.mjs"];
const npm = (id, script, timeout, extra={}) => ({ id, args:["run",script], timeout, ...extra });
const node = (id, command, timeout, extra={}) => ({ id, node:true, args:command.split(" "),timeout,...extra });
const postgres = { type:"PostgreSQL", environment:"Docker · postgres:18.7-trixie", isolation:"separate disposable instance" };
const browser = { type:"browser", environment:"built app · Playwright Core · Chromium 1260 · isolated PG", isolation:"run + phase" };
export const security = ["audit","audit-mail","audit-planning"];
export const fast = [...security,"metadata","host-pins","registry","public","types","lint"];
export const integration = ["migration-input","journey","research","cost","controls","economics","privacy","privacy-calendar","products","cohorts","enrollments","commercial-links","performance","revenue"];
export const release = [...fast,"application","contracts","deploy","docker",...integration,"release-smokes"];
const research = { ...postgres,domain:"research",baseline:172 };
const economics = { ...postgres,domain:"economics",baseline:183 };
const suites = [
  ...[null,mail,planning].map((prefix,i)=>({id:security[i],type:"security",domain:"dependencies",timeout:135,
    args:[...(prefix?["--prefix",prefix]:[]),"audit","--audit-level=moderate"],environment:"npm registry"})),
  node("migration-input","scripts/verify-migration-input.mjs",45,{type:"migration integrity",environment:"clean Git blobs",proof:["PASS migration inputs"]}),
  npm("metadata","release:check",30),
  node("host-pins","scripts/check-host-runtime-contract.mjs",30),
  node("registry","--import tsx --test --test-concurrency=1 "+governance.join(" "),80,{type:"unit",environment:"Git checkout"}),
  npm("public","test:public-privacy",100,{domain:"privacy",type:"privacy",environment:"Git checkout"}),
  npm("types","typecheck",180),npm("lint","lint",240),
  npm("application","test:raw",360,{type:"production build",isolation:"one build, ordered Node batches"}),
  npm("contracts","test:contracts:raw",160,{type:"application contracts"}),
  npm("deploy","test:deploy",190,{type:"deployment compatibility",environment:"Git, pinned legacy Node + Compose"}),
  npm("docker","release:verify",1200,{type:"Docker verification",environment:"Docker BuildKit",isolation:"verification target"}),
  npm("journey","test:research:postgres",230,{...research,domain:"strategy",env:{PHASE10_CASE:"journey"},
    proof:["PASS revised single quote","PASS same quote","PASS feedback MISSED"]}),
  npm("research","test:research:postgres",230,{...research,proof:["PASS planning","PASS real generated jobs Worker"]}),
  node("cost","--import tsx scripts/test-product-costs-postgres.mjs",180,{...postgres,baseline:178,domain:"cost",proof:["PASS exact consumption"]}),
  node("controls","--import tsx scripts/test-product-economics-postgres.mjs",250,
    {...economics,domain:"finance-setup",env:{PHASE10_CASE:"controls"},proof:["PASS two-person MANAGEMENT_1","PASS switching and concurrent posting"]}),
  ...["economics","privacy"].map((id,i)=>node(id,"--import tsx scripts/test-product-economics-postgres.mjs",220,
    {...economics,domain:id,env:i?{PHASE10_CASE:"privacy"}:{},type:i?"Worker":"historical upgrade",
      proof:i?["PASS leased XLSX","PASS independent staff export","PASS Worker erase"]:["PASS A 100000","PASS hidden shared enrollment"]})),
  ...["privacy-calendar","products","cohorts","enrollments","commercial-links"].map(id=>npm(id,"test:"+id+":postgres",130,{...postgres,domain:id})),
  npm("performance","test:product-performance:postgres",200,{...postgres,type:"performance",domain:"intelligence"}),
  npm("revenue","test:revenue:current:postgres",1260,{...postgres,domain:"revenue",proof:["CURRENT_SCHEMA PASS test-commission-postgres","REVENUE_CURRENT_SCHEMA_POSTGRES_PASS"]}),
  npm("commission","test:commissions:postgres",160,{...postgres,domain:"commission"}),
  node("release-smokes","scripts/release-gate.mjs",2300,{...browser,type:"API + browser",requires:["application"],proof:["Staged Chromium 1260 QA passed","Release gate passed"]}),
  npm("build","build:raw",300,{type:"production build"}),
  node("configuration-db","scripts/test-v334-followup-postgres.mjs",120,{...postgres,domain:"finance-setup",proof:["PASS admin configuration","PASS channel account pagination"]}),
  npm("finance-ui","qa:chromium-1260",425,{...browser,requires:["build"],env:{QA_PHASE:"finance-setup"},proof:["Targeted finance-setup passed"]}),
  npm("management-ui","qa:chromium-1260",540,{...browser,requires:["build"],env:{QA_PHASE:"management"},proof:["Targeted management passed"]}),
  ...[mail,planning].map((prefix,i)=>({id:i?"planning":"mail",args:["--prefix",prefix,"test"],domain:i?"planning":"mail",type:i?"unit":"Worker",environment:"independent npm ci",timeout:150})),
  {id:"mail-deploy",args:["--prefix",mail,"run","test:deployment"],domain:"mail",type:"deployment compatibility",environment:"mail npm ci",timeout:150},
  {id:"planning-db",args:["--prefix",planning,"run","test:postgres"],domain:"planning",type:"PostgreSQL",environment:"planning npm ci, Prisma emit, Docker",timeout:300},
  ...retained.map(file=>node("standalone-"+file.slice(6,-9),"--import tsx --test --test-isolation=none "+file,160,
    {domain:"retained",type:file.includes("linux")?"deployment compatibility":"historical contracts",
     environment:file.includes("linux")?"Linux host fixtures":"pinned project, file-specific schema expectations"})),
  ...Object.keys(dbEntries).map(key=>npm(key,key,Math.max(240,Number(dbEntries[key].match(/--timeout-seconds (\d+)/)?.[1]||100)+30),
    {...postgres,domain:key.split(":").slice(1,-1).join("-"),
      isolation:key.endsWith(":raw")?"explicit external synthetic fixture only":postgres.isolation,environment:key==="test:phase9:integrated"?"archived Phase 9 inputs, images, manifests":dbEntries[key].includes("powershell")?"Windows PowerShell, disposable PostgreSQL":postgres.environment})),
  ...Object.keys(nodeGroups).map(key=>npm(key,key,360,{domain:key.slice(5),type:"Node",isolation:"ordered argument vectors"})),
];

export function index(entries){
  const table=new Map();
  for(const item of entries){
    assert.ok(item.id && !table.has(item.id),"duplicate or empty suite "+item.id);
    table.set(item.id,item);
  }
  return table;
}
export const registry=index(suites.map(item=>({
  domain:"engineering",type:"static",environment:"pinned Node + npm ci",isolation:"separate process",
  requires:[],evidence:"private log + SHA-256",release:release.includes(item.id),
  level:fast.includes(item.id)?1:integration.includes(item.id)?3:release.includes(item.id)?4:2,...item
})));

export function ordered(ids,table=registry){
  const done=new Set(), pending=new Set();
  function visit(id){
    if(done.has(id))return;
    const entry=table.get(id);
    assert.ok(entry,"unknown suite "+id);
    assert.ok(!pending.has(id),"recursive suite "+id);
    pending.add(id);
    for(const dep of entry.requires??[])visit(dep);
    pending.delete(id);done.add(id);
  }
  ids.forEach(visit);
  assert.ok(done.size,"empty scope");
  return [...done];
}

export function validateGroups(groups=nodeGroups){
  // Protect the ordered v3.68.0 argv (including flags and process boundaries), while allowing additions.
  const baseline=Object.entries(groups).slice(0,40);
  const hash=createHash("sha256").update(JSON.stringify(Object.fromEntries(baseline))).digest("hex");
  assert.equal(hash,"d42fabdcc100d52b4231db96a25b5e3c97114e66e3a5a96e36956ba79fe0a1a3","Original ordered Node batches changed");
}
