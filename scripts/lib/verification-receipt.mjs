import { readFileSync, writeFileSync, lstatSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { select } from "../../tests/suites/selection.mjs";
import { registry } from "../../tests/suites/registry.mjs";
import identity from "./qa-identity.cjs";
import { merge } from "./browser-gate.mjs";

export const readJson=file=>JSON.parse(readFileSync(file,"utf8"));
export function digest(file){
  assert.ok(lstatSync(file).isFile());
  return identity.hash(readFileSync(file));
}
export function writeReceipt(dir,doc){
  const name=path.join(dir,"attestation.json");
  writeFileSync(name,JSON.stringify(doc,null,2),{mode:0o600});
  writeFileSync(name+".sha256",digest(name)+"\n",{mode:0o600});
}
export function proof(entry,log){
  for(const marker of entry.proof??[])assert.ok(log.includes(marker),"Missing "+marker);
  const counts={};
  for(const [,key,n] of log.matchAll(/^(?:ℹ|#) (tests|pass|fail|skipped|cancelled|todo) (\d+)\s*$/gm))
    counts[key]=(counts[key]??0)+Number(n);
  if(counts.tests!==undefined){
    assert.ok(counts.pass>0 && !counts.fail && !counts.cancelled,"Node tests missing or failed");
  }
  if(["registry","application","contracts","deploy","public"].includes(entry.id))
    assert.ok(counts.pass>0,"missing Node summary");
  return counts;
}
export function verify(dir,current=true){
  const name=path.join(dir,"attestation.json");
  assert.equal(digest(name),readFileSync(name+".sha256","utf8").trim());
  const doc=readJson(name),{scope,domains,files}=doc.plan;
  assert.equal(path.basename(dir),doc.runId);
  assert.match(doc.runId,/^[\w-]{8,90}$/);
  assert.deepEqual(doc.plan,select(scope,domains,files));
  assert.deepEqual(doc.steps.map(x=>x.id),doc.plan.selected.map(x=>x.id));
  assert.equal(doc.result,"PASS");
  assert.equal(doc.release,scope==="release"?"LOCAL_PASS":"NOT_RUN");
  assert.ok(Date.parse(doc.finishedAt)>=Date.parse(doc.startedAt));
  assert.match(doc.input.gitTree,/^[a-f0-9]{40}$/);
  assert.match(doc.input.sourceFingerprint,/^[a-f0-9]{64}$/);
  if(current)assert.deepEqual(identity.candidate("local"),doc.input);
  for(const step of doc.steps){
    assert.equal(step.state,"PASS");assert.equal(step.exitCode,0);
    assert.ok(step.elapsed>=0 && Date.parse(step.end)>=Date.parse(step.start));
    assert.equal(step.log,step.id.replaceAll(":","-")+".log");
    const file=path.join(dir,step.log);
    assert.equal(digest(file),step.sha256);
    assert.deepEqual(step.counts,proof(registry.get(step.id),readFileSync(file,"utf8")));
    if(step.id==="docker"){
      assert.match(doc.image,/^sha256:[a-f0-9]{64}$/);
      assert.equal(readFileSync(path.join(dir,"image.iid"),"utf8").trim(),doc.image);
    }
    if(["release-smokes","management-ui","finance-ui"].includes(step.id)){
      const root=path.join("work/browser-qa-chromium-1260/runs",doc.runId);
      const run=readJson(path.join(root,"run.json"));
      assert.equal(run.id,doc.runId);
      assert.deepEqual({...run.input,baseUrl:"local"},doc.input);
      const full=step.id==="release-smokes";
      const report=path.join(root,full?"report.json":"phases/"+registry.get(step.id).env.QA_PHASE+"/report.json");
      assert.equal(digest(report),(step.browser??doc.browser).sha256);
      assert.equal(readJson(report).runId,doc.runId);
      if(full){
        const reports=merge(root,run);
        const combined=readJson(report);
        assert.equal(combined.result,"PASS");
        assert.deepEqual(combined.errors,[]);
        assert.deepEqual(combined.pages,reports.flatMap(x=>x.report.pages));
      }
    }
  }
  return doc;
}
