import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { relativeBusinessDate } from "../scripts/test-product-economics-fixture.mjs";
import { dbEntries, governance, hostOnly, index, integration, inventory, nodeGroups, ordered, registry, release, validateGroups } from "./suites/registry.mjs";
import { select } from "./suites/selection.mjs";
import { proof, verify, writeReceipt, digest } from "../scripts/lib/verification-receipt.mjs";
import identity from "../scripts/lib/qa-identity.cjs";

const scripts=JSON.parse(readFileSync("package.json")).scripts;

test("Original batches, captcha separation and real Git host tests retain their execution paths",()=>{
  validateGroups();
  const list=name=>nodeGroups[name].flat().filter(x=>x.startsWith("tests/"));
  const first=list("test:raw"), second=list("test:contracts:raw");
  assert.deepEqual([first.length,second.length,first.filter(x=>second.includes(x)).length],[64,86,60]);
  assert.deepEqual(nodeGroups["test:raw"].map(g=>g.filter(x=>x.startsWith("tests/")).length),[63,1]);
  assert.deepEqual(nodeGroups["test:contracts:raw"].map(g=>g.filter(x=>x.startsWith("tests/")).length),[77,8,1]);
  assert.equal(list("test:deploy:raw").length,11);
  assert.ok(hostOnly.includes("tests/host-cross-commit.test.mjs"));
  assert.throws(()=>validateGroups({...nodeGroups,"test:raw":[]}));
  const all=[...Object.keys(dbEntries),...Object.keys(nodeGroups)];
  for(const key of all)assert.equal(scripts[key],"node scripts/run-node-suite.mjs "+key);
  assert.equal(all.filter(k=>k.endsWith(":postgres")).length,51);
  assert.ok(Object.keys(scripts).filter(k=>k.endsWith(":postgres")).every(k=>k in dbEntries));
});

test("Every tracked or proposed test and every registered command exists",()=>{
  const listed=execFileSync("git",["ls-files","--cached","--others","--exclude-standard","-z"],{encoding:"utf8",maxBuffer:8388608}).split("\0");
  const files=new Set([...Object.values(nodeGroups).flat(2).filter(x=>x.startsWith("tests/")),...governance,...hostOnly,...Object.keys(inventory)]);
  for(const file of files)assert.ok(existsSync(file),file);
  for(const file of listed)if(/^(?:tests\/(?!suites\/)|scripts\/(?:test-|phase(?:9|10)-|qa-|smoke-|browser-qa|verify-.*(?:performance|browser|migration-input|chromium-runtime))|(?:infrastructure\/email-delivery-worker|planning-source\/[^/]+)\/test\/)/.test(file)
    && /\.(?:js|[cm]js|tsx?|sh|ps1|py)$/.test(file))assert.ok(files.has(file),"Unregistered "+file);
  for(const cmd of [...Object.values(dbEntries),...Object.values(scripts)])
    for(const [,file] of cmd.matchAll(/(?:^|\s)(scripts\/[\w/-]+\.(?:[cm]js|ps1|ts))(?=\s|$)/g))assert.ok(existsSync(file),file);
  for(const {args,node} of registry.values()){
    if(node)for(const file of args.filter(x=>/^(scripts|tests)\//.test(x)))assert.ok(existsSync(file),file);
    else if(args[0]==="run")assert.ok(scripts[args[1]],args[1]);
  }
});
test("Governance references resolve in a Git checkout, independent of private local files",()=>{
  const tracked=new Set(execFileSync("git",["ls-files","--cached","-z"],{encoding:"utf8",maxBuffer:8388608}).split("\0"));
  for(const source of ["AGENTS.md","docs/INDEX.md","docs/REGRESSION_TESTING.md","docs/DEVELOPMENT_CONTRACTS.md",
    "docs/UI_ACCEPTANCE_STANDARD.md","docs/ENGINEERING_GOVERNANCE.md"]){
    const links=readFileSync(source,"utf8").matchAll(/\]\(([^)]+)\)/g);
    for(const [,href] of links){
      if(/^(https?:|mailto:|#)/.test(href))continue;
      const target=path.posix.join(path.posix.dirname(source),href.split("#")[0]);
      assert.ok(tracked.has(target)&&existsSync(target),source+" links to untracked or missing "+target);
    }
  }
});
test("Release closure, duplicate, cycle, conditional proof and unknown scope",()=>{
  assert.equal(ordered([...registry.keys()]).length,registry.size);
  for(const id of ["migration-input","registry","public","contracts","deploy","docker","journey","research","privacy","cost","economics","revenue","release-smokes"])
    assert.ok(release.includes(id),id);
  assert.throws(()=>index([{id:"a"},{id:"a"}]));
  assert.throws(()=>ordered(["a"],index([{id:"a",requires:["b"]},{id:"b",requires:["a"]}])));
  assert.throws(()=>ordered(["missing"]));
  assert.throws(()=>select("domain",["no-such-scope"]));
  for(const key of ["journey","privacy","revenue"])assert.throws(()=>proof(registry.get(key),"other tests passed"));
  assert.equal(registry.get("journey").env.PHASE10_CASE,"journey");
  assert.equal(registry.get("privacy").env.PHASE10_CASE,"privacy");
  assert.ok(integration.includes("research"));
  assert.ok(integration.includes("controls"));
  assert.equal(registry.get("controls").env.PHASE10_CASE,"controls");
  assert.throws(()=>proof(registry.get("controls"),"PASS two-person MANAGEMENT_1"));
  const layers=new Set(["application","contracts","deploy","docker","release-smokes"]);
  for(const id of [...integration,...layers])assert.ok(registry.get(id).release,id);
  for(const key of Object.keys(dbEntries))assert.doesNotMatch(dbEntries[key],/run-verification|run-node-suite|npm run/);
  for(const protectedKey of ["verify:release","release:gate"])assert.equal(scripts[protectedKey],"node scripts/run-verification.mjs release");
});
test("Path decisions explain dependencies, widen on unknown, schema, security or tooling",()=>{
  const affected=(...files)=>select("affected",[],files).selected.map(x=>x.id);
  assert.ok(!affected("docs/INDEX.md").includes("docker"));
  assert.ok(affected("lib/product-planning.ts").includes("research"));
  const both=affected("lib/quote.ts","lib/product-operations.ts");
  for(const id of ["revenue","economics","cost","journey","management-ui"])assert.ok(both.includes(id));
  for(const file of ["db/migrations/change.sql","lib/permissions.ts","x.unknown","package-lock.json","scripts/test-a.mjs"]){
    assert.deepEqual(affected(file),release);
  }
});
test("Synthetic business days preserve adjacent windows across leap, month end and year end",()=>{
  for(const today of ["2027-01-01","2028-02-29","2029-04-30","2026-12-31"]){
    const d=relativeBusinessDate(today);
    assert.equal(d("2026-12-31"),today);
    assert.equal(Date.parse(today)-Date.parse(d("2026-07-01")),183*86400000);
    assert.equal(Date.parse(d("2026-07-01"))-Date.parse(d("2025-12-29")),184*86400000);
  }
  assert.equal(relativeBusinessDate("2027-01-01")("2026-12-30"),"2026-12-31");
});
test("A digest alone, partial evidence or a changed log cannot certify a run",()=>{
  const dir=mkdtempSync("work/receipt-check-");
  try{
    const plan=select("security"),now=new Date().toISOString();
    const steps=plan.selected.map(({id})=>{
      const log=id+".log",file=path.join(dir,log);
      writeFileSync(file,"fixture");
      return {id,log,sha256:digest(file),state:"PASS",exitCode:0,start:now,end:now,elapsed:0,counts:{}};
    });
    const doc={runId:path.basename(dir),plan,input:identity.candidate("local"),startedAt:now,finishedAt:now,steps,result:"PASS",release:"NOT_RUN"};
    writeReceipt(dir,doc);verify(dir,false);
    writeReceipt(dir,{...doc,steps:steps.slice(1)});assert.throws(()=>verify(dir,false));
    writeReceipt(dir,doc);writeFileSync(path.join(dir,"audit.log"),"different");
    assert.throws(()=>verify(dir,false));
  }finally{rmSync(dir,{recursive:true,force:true})}
});
