import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import runtime from "./chromium-runtime-path.cjs";
import identity from "./qa-identity.cjs";

const json=file=>JSON.parse(fs.readFileSync(file,"utf8"));
export const write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2),{flag:"wx",mode:0o600});
import { releasePhases } from "../../tests/suites/browser.mjs";
export { releasePhases };
export const financeActions=["upgrade","mfa","empty","fields","uncertain","revision","draft","review","active","periods","scope","pagination","controls","joint","mandate","posting","third-poster","workspace","maintenance","revocation"];
export const managementActions=["nav","research","revenue","strategy","quote","admin","policy","commission","links","export","delete","contract","allocation","compare"];

export function checkIdentity(input) {
  for(const key of ["gitSha","gitTree"])assert.match(input[key],/^[a-f0-9]{40}$/,key);
  for(const key of ["sourceFingerprint","gitStatusDigest","buildHash","migrationDigest"])assert.match(input[key],/^[a-f0-9]{64}$/,key);
  assert.ok(input.appVersion && input.migrationHead && input.migrationCount>0 && input.baseUrl);
  assert.equal(input.playwrightCoreVersion,runtime.playwrightCoreVersion);
}
export function validate(report,run,phase){
  assert.equal(report.browser,"ms-playwright/chromium-1260");
  assert.equal(report.browserVersion,runtime.browserVersion);
  assert.equal(report.executable,run.executable);
  assert.equal(report.runId,run.id);
  assert.equal(report.phase,phase);
  assert.ok(Date.parse(report.runAt)>=Date.parse(run.startedAt)&&Date.parse(report.runAt)<=Date.now(),"stale evidence");
  assert.deepEqual(report.errors,[]);
  assert.ok(Array.isArray(report.warnings)&&Array.isArray(report.pages)&&report.pages.length>0,"empty phase");
  assert.ok(Number.isInteger(report.identity.created)&&report.identity.created>=0);
  assert.equal(report.identity.created,report.identity.cleaned);
  const expected={...run.input};
  if(phase==="management"||phase==="finance-setup"){
    // Independent DB, ephemeral loopback server, identical local production build.
    assert.match(report.evidence.baseUrl,/^http:\/\/127\.0\.0\.1:\d+$/);
    expected.baseUrl=report.evidence.baseUrl;
    assert.deepEqual(report.actions,phase==="management"?managementActions:financeActions);
    assert.ok(report.pages.length>=(phase==="management"?30:12));
  }
  assert.deepEqual(report.evidence,expected,"mismatched evidence");
}
function evidenceFiles(directory){
  return Object.fromEntries(fs.readdirSync(directory,{recursive:true,withFileTypes:true})
    .filter(x=>x.isFile()).map(x=>path.join(x.parentPath,x.name)).sort()
    .filter(x=>x!==path.join(directory,"receipt.json"))
    .map(x=>[path.relative(directory,x),identity.hash(fs.readFileSync(x))]));
}
export function seal(root,run,name,elapsed){
  const dir=path.join(root,"phases",name);
  const report=json(path.join(dir,"report.json"));
  validate(report,run,name);
  if(name==="management"||name==="finance-setup")for(const page of report.pages)assert.ok(fs.statSync(path.join(dir,page.name+".png")).size>1000);
  write(path.join(dir,"receipt.json"),{id:run.id,name,elapsed,status:"PASS",files:evidenceFiles(dir)});
}
export function merge(root,run,required=releasePhases){
  checkIdentity(run.input);
  assert.deepEqual(run.required,required);
  const actual=fs.readdirSync(path.join(root,"phases")).sort();
  assert.deepEqual(actual,[...required].sort(),"missing or unknown stage");
  return required.map(name=>{
    const dir=path.join(root,"phases",name), receipt=json(path.join(dir,"receipt.json"));
    assert.equal(receipt.status,"PASS");
    assert.equal(receipt.id,run.id);
    assert.equal(receipt.name,name);
    assert.deepEqual(receipt.files,evidenceFiles(dir),"damaged or missing evidence");
    const report=json(path.join(dir,"report.json"));
    validate(report,run,name);
    return {name,durationMs:receipt.elapsed,report};
  });
}
