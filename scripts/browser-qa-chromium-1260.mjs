import fs from "node:fs";
import path from "node:path";
import { runBounded } from "./lib/bounded-process.mjs";

import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import runtime from "./lib/chromium-runtime-path.cjs";
import identity from "./lib/qa-identity.cjs";
import { merge, releasePhases, seal, write, checkIdentity } from "./lib/browser-gate.mjs";
const output = path.resolve(process.env.QA_OUTPUT_DIR || "work/browser-qa-chromium-1260");
const browserScript = path.resolve("scripts/browser-qa-chromium-1260.cjs");
const baseEnvironment = { ...process.env, QA_BASE_URL: process.env.QA_BASE_URL || process.env.APP_URL || "http://localhost:3200" };


import { phases, findPhase } from "../tests/suites/browser.mjs";
const requested = process.env.QA_PHASE?.trim();
const mode = process.env.QA_MERGE_ONLY === "1" ? "merge-only" : requested ? requested.includes(",") ? "selected" : "targeted" : "full";
const partial = mode==="selected" || mode==="targeted";
if (mode==="merge-only" && (requested || !process.env.QA_RUN_ID)) throw Error("Merge needs a run ID and no phase filter");
const id = process.env.QA_RUN_ID ?? randomUUID();
assert.match(id,/^[a-zA-Z0-9_-]{8,90}$/);
const rootOutput = path.join(output,"runs",id);
const manifest=path.join(rootOutput,"run.json");
const names = partial ? requested.split(",").map(x=>x.trim()) : mode==="full"?releasePhases:[];
assert.equal(new Set(names).size,names.length);
const selectedPhases=names.map(name=>{
  const result=findPhase(name);
  if(!name || result.length!==1 || result[0].name!==name)throw Error("Unknown QA_PHASE "+name);
  return result[0];
});
const targetedOnly=partial && names.some(name=>!releasePhases.includes(name));
const required=targetedOnly?names:releasePhases;
const input=identity.candidate(baseEnvironment.QA_BASE_URL.replace(/\/$/,""));
if(!targetedOnly)checkIdentity(input);
let run={id,input,startedAt:new Date().toISOString(),executable:runtime.chromium1260Path(),required};
if(mode==="merge-only" || fs.existsSync(manifest)){
  if(!["merge-only","selected","targeted"].includes(mode)||!process.env.QA_RUN_ID)throw Error("Use a fresh run ID");
  const previous=JSON.parse(fs.readFileSync(manifest,"utf8"));
  run.startedAt=previous.startedAt;
  assert.deepEqual(previous,run,"run identity changed");
  if(Date.now()-Date.parse(run.startedAt)>86400000)throw Error("Expired run");
}else{
  fs.mkdirSync(path.join(rootOutput,"phases"),{recursive:true});
  write(manifest,run);
}
console.log("[QA]",mode,id);
for(const phase of selectedPhases){
  const phaseOutput=path.join(rootOutput,"phases",phase.name);
  fs.mkdirSync(phaseOutput);
  const started=Date.now();
  await runBounded({
    command:process.execPath,
    args:phase.name==="finance-setup"?["scripts/qa-finance-setup.mjs"]:phase.name==="management"?["--import","tsx","scripts/qa-management.mjs"]:[browserScript],
    label:"Chromium "+phase.name,timeoutMs:phase.timeout*1000,
    idleTimeoutMs:phase.name==="finance-setup"?120000:phase.name==="management"?90000:30000,heartbeatMs:10000,
    env:{...baseEnvironment,...phase.env,QA_OUTPUT_DIR:phaseOutput,QA_RUN_PHASE:phase.name,QA_RUN_ID:id}
  });
  if(releasePhases.includes(phase.name))seal(rootOutput,run,phase.name,Date.now()-started);
  else{
    const report=JSON.parse(fs.readFileSync(path.join(phaseOutput,"report.json"),"utf8"));
    assert.equal(report.runId,id);
    assert.deepEqual(report.errors,[]);
    assert.equal(report.browserVersion,runtime.browserVersion);
  }
}
if(partial){
  console.log((mode==="targeted"?"Targeted ":"Selected ")+requested+" passed. No full release verdict.");
}else{
const completedReports=merge(rootOutput,run).map(x=>({...x,timeoutSeconds:findPhase(x.name)[0].timeout}));
assert.deepEqual(identity.candidate(input.baseUrl),input,"inputs changed during run");
const first = completedReports[0]?.report ?? {};
const combined = {
  runAt: new Date().toISOString(),
  browser: first.browser,
  executable: first.executable,
  browserVersion: first.browserVersion,
  evidence: first.evidence,
  staged: true, mode, runId:id, result:"PASS",
  totalElapsedMs: completedReports.reduce((total, phase) => total + phase.durationMs, 0),
  phases: completedReports.map(({ name, timeoutSeconds, durationMs, report }) => ({
    name,
    timeoutSeconds,
    durationMs,
    pages: report.pages.length,
    errors: report.errors.length,
    warnings: report.warnings.length,
    identity: report.identity,
  })),
  pages: completedReports.flatMap(({ report }) => report.pages),
  errors: completedReports.flatMap(({ name, report }) => report.errors.map((error) => ({ phase: name, ...error }))),
  warnings: completedReports.flatMap(({ name, report }) => report.warnings.map((warning) => ({ phase: name, ...warning }))),
  identity: completedReports.reduce(
    (total, { report }) => ({
      created: total.created + report.identity.created,
      cleaned: total.cleaned + report.identity.cleaned,
    }),
    { created: 0, cleaned: 0 },
  ),
};
write(path.join(rootOutput,"report.json"),combined);
process.stdout.write(
  `\nStaged Chromium 1260 QA passed ${combined.pages.length} page/viewports in `
  + `${Math.round(combined.totalElapsedMs / 1_000)}s across ${phases.length} bounded stages.\n`,
);
}
