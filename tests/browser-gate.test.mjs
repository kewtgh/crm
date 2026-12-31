import { browserPhases } from "./suites/browser.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import runtime from "../scripts/lib/chromium-runtime-path.cjs";
import { write, seal, merge, releasePhases, managementActions, financeActions } from "../scripts/lib/browser-gate.mjs";

function fixture(t){
  mkdirSync("work",{recursive:true});
  const root=mkdtempSync("work/browser-proof-");
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const input={gitTree:"1".repeat(40),gitSha:"2".repeat(40),gitState:"clean",sourceFingerprint:"f".repeat(64),
    buildHash:"a".repeat(64),migrationHead:"183",migrationCount:188,migrationDigest:"d".repeat(64),gitStatusDigest:"e".repeat(64),
    playwrightCoreVersion:runtime.playwrightCoreVersion,baseUrl:"http://127.0.0.1:3200",appVersion:"synthetic"};
  const run={required:releasePhases,id:path.basename(root),input,startedAt:new Date().toISOString(),executable:"test"};
  function complete(name,modify=()=>{}){
    const dir=path.join(root,"phases",name);
    mkdirSync(dir,{recursive:true});
    const report={browser:"ms-playwright/chromium-1260",browserVersion:runtime.browserVersion,executable:"test",
      phase:name,runId:run.id,evidence:{...input},runAt:new Date().toISOString(),errors:[],warnings:[],identity:{created:1,cleaned:1},pages:[{}]};
    if(name==="management"||name==="finance-setup"){
      report.actions=name==="management"?managementActions:financeActions;
      report.pages=Array.from({length:30},(_,i)=>({name:String(i)}));
      for(const page of report.pages)writeFileSync(path.join(dir,page.name+".png"),Buffer.alloc(1050));
    }
    modify(report);
    write(path.join(dir,"report.json"),report);
    seal(root,run,name,10);
  }
  return {root,run,complete};
}
test("All pinned phases required, a single successful targeted receipt cannot release",t=>{
  assert.equal(new Set(browserPhases.map(x=>x.name)).size,browserPhases.length);
  assert.ok(browserPhases.length>=85);
  const {root,run,complete}=fixture(t);
  complete(releasePhases[0]);assert.throws(()=>merge(root,run));
  assert.ok(!existsSync(path.join(root,"report.json")));
  for(const phase of releasePhases.slice(1))complete(phase);
  assert.ok(releasePhases.includes("finance-setup"));
  assert.equal(merge(root,run).length,13);
  const file=path.join(root,"phases",releasePhases[2],"report.json");
  writeFileSync(file,"{");assert.throws(()=>merge(root,run),/damaged/);
});
test("Finance setup requires independent activation and real pagination evidence",t=>{
  const {complete}=fixture(t);
  for(const required of ["active","controls","joint","posting","third-poster","mandate"])
    assert.throws(()=>complete("finance-setup",r=>{r.actions=r.actions.filter(x=>x!==required);}));
});
for(const [name,change] of Object.entries({
  failure:r=>r.errors.push("error"),cleanup:r=>r.identity.cleaned--,empty:r=>r.pages=[],
  tree:r=>r.evidence.gitTree="old",build:r=>r.evidence.buildHash="old",migration:r=>r.evidence.migrationHead="old",
  otherRun:r=>r.runId="previous",old:r=>r.runAt="2001-01-01",wrongPhase:r=>r.phase="unknown",
  browser:r=>r.browserVersion="latest",fingerprint:r=>r.evidence.sourceFingerprint="other"
})){
  test("Reject "+name,t=>{
    const {root,complete}=fixture(t);
    assert.throws(()=>complete(releasePhases[0],change));
    assert.ok(!existsSync(path.join(root,"report.json")));
  });
}
test("CLI rejects merge-only without a registered run, unknown phase and stale public PASS",t=>{
  const {root}=fixture(t);
  const invoke=(exe,env,cwd)=>spawnSync(process.execPath,[path.resolve("scripts/"+exe+".mjs")],{
    cwd,env:{...process.env,QA_RUN_ID:"absent-run",QA_OUTPUT_DIR:path.resolve(root),...env},timeout:20000,encoding:"utf8"});
  for(const env of [{QA_MERGE_ONLY:"1"},{QA_PHASE:"not-a-phase"}]){
    const r=invoke("browser-qa-chromium-1260",env);
    assert.equal(r.status,1);
    assert.ok(!existsSync(path.join(root,"runs/absent-run/report.json")));
  }
  const dir=path.join(root,"work/ci-private");
  mkdirSync(dir,{recursive:true});
  write(path.join(dir,"release-status.json"),{stage:"release",result:"PASS"});
  const publication=invoke("publish-public-ci-artifacts",{},root);
  assert.equal(publication.status,1);
  assert.match(publication.stderr,/PUBLICATION_FAILED/);
  assert.ok(!existsSync(path.join(root,"work/public-artifacts/browser-qa-summary.json")));
});
test("Linux selects only pinned Playwright directories and exact driver",()=>{
  const shell=runtime.chromium1260Path({XDG_CACHE_HOME:"cache"},"home",p=>p.includes("headless_shell"),"linux");
  assert.equal(shell,path.join("cache","ms-playwright","chromium_headless_shell-1260","chrome-headless-shell-linux64","chrome-headless-shell"));
  assert.match(runtime.chromium1260Path({},"home",()=>true,"linux"),/chromium-1260[\\/]chrome-linux64[\\/]chrome$/);
  return assert.rejects(runtime.launchChromium1260("/usr/bin/chromium"),/revision/);
});
