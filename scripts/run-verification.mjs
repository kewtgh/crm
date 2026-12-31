import { browserPhases } from "../tests/suites/browser.mjs";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, openSync, writeSync, closeSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { registry, inventory, describeFile, nodeGroups, dbEntries, hostOnly } from "../tests/suites/registry.mjs";
import { select } from "../tests/suites/selection.mjs";
import { runBounded } from "./lib/bounded-process.mjs";
import identity from "./lib/qa-identity.cjs";
import { proof, readJson, writeReceipt, digest, verify } from "./lib/verification-receipt.mjs";

function git(...args){
  return execFileSync("git",args,{encoding:"utf8",timeout:15000,maxBuffer:8388608}).split("\0").filter(Boolean);
}
function changed(){
  const base=process.env.VERIFY_BASE_SHA||"HEAD";
  if(base!=="HEAD")assert.match(base,/^[a-f0-9]{40}$/);
  return [...new Set([...git("diff","--no-renames","--name-only","-z",base,"--"),
    ...git("ls-files","--others","--exclude-standard","-z")])].sort();
}
const [scope,...args]=process.argv.slice(2);
const dry=args.includes("--dry-run");
const domains=args.filter(x=>x!=="--dry-run");
if(scope==="inventory"){
  console.log(JSON.stringify({suites:[...registry.values()],nodeGroups,dbEntries,hostOnly,browserPhases,inventory:Object.entries(inventory).map(args=>describeFile(...args))},null,2));
}else if(scope==="receipt"){
  assert.equal(domains.length,1);
  const checked=verify(path.resolve(domains[0]));
  console.log("Verified",checked.scope,checked.runId,checked.input.gitTree,checked.result);
}else{
  const plan=select(scope,domains,scope==="affected"?changed():[]);
  const steps=plan.selected.map(({id,why})=>{
    const {environment,timeout}=registry.get(id);
    return {id,why,environment,timeout,state:"NOT_RUN"};
  });
  if(dry)console.log(JSON.stringify({result:"PREVIEW",steps,omitted:plan.omitted},null,2));
  else await execute(plan,steps);
}

async function execute(plan,steps){
  const runId=process.env.VERIFICATION_RUN_ID||randomUUID();
  assert.match(runId,/^[a-zA-Z0-9_-]{8,90}$/);
  const dir=path.resolve("work/verification",runId);
  mkdirSync(dir,{recursive:true,mode:0o700});
  const input=identity.candidate("local");
  const doc={version:1,scope,plan,runId,input,steps,startedAt:new Date().toISOString(),npm:process.env.npm_config_user_agent,
    result:"BLOCKED",release:"NOT_RUN",remote:"NOT_RUN",production:"NOT_AUTHORIZED"};
  console.log("Run",runId,steps.map(x=>x.id).join(" → "),"omitted",plan.omitted.length,"see attestation.json");
  writeReceipt(dir,doc);
  try{
    for(const step of steps){
      const entry=registry.get(step.id);
      const env={...process.env,QA_RUN_ID:runId};
      for(const key of ["PHASE10_CASE","PHASE9_STAGE","RESEARCH_BROWSER","QA_PHASE","QA_MERGE_ONLY","QA_OUTPUT_DIR","QA_PHASE9","ONLY"])delete env[key];
      Object.assign(env,entry.env);
      const argv=entry.node?[...entry.args]:[process.env.npm_execpath,...entry.args];
      if(step.id==="docker")argv.push("--","--iidfile",path.join(dir,"image.iid"));
      const begin=Date.now();
      console.log(step.id,step.environment,step.timeout+"s");
      step.start=new Date().toISOString();
      step.log=step.id.replaceAll(":","-")+".log";
      const file=path.join(dir,step.log);
      const fd=openSync(file,"wx",0o600),output={write:buf=>writeSync(fd,buf)};
      step.exitCode=null;
      try{
        try{
          const result=await runBounded({command:process.execPath,args:argv,label:step.id,
            timeoutMs:entry.timeout*1000,idleTimeoutMs:Math.min(220,entry.timeout)*1000,env,drainOutput:true,stdout:output,stderr:output});
          step.exitCode=result.code;
        }finally{ closeSync(fd);step.sha256=digest(file); }
        step.counts=proof(entry,readFileSync(file,"utf8"));
        if(step.id==="docker")doc.image=readFileSync(path.join(dir,"image.iid"),"utf8").trim();
        if(["build","application"].includes(step.id))input.buildHash=identity.buildHash();
        if(["release-smokes","management-ui","finance-ui"].includes(step.id)){
          const report=path.join("work/browser-qa-chromium-1260/runs",runId,step.id==="release-smokes"?"report.json":"phases/"+entry.env.QA_PHASE+"/report.json");
          const {browser,browserVersion}=readJson(report);
          step.browser={browser,browserVersion,report,sha256:digest(report)};
          doc.browser=step.browser;
        }
        step.state="PASS";
      }catch(error){
        const code=/exited with (\d+)/.exec(error.message);
        if(code)step.exitCode=Number(code[1]);
        step.state=error.code==="ENOENT"?"BLOCKED":"FAIL";
        step.reason=error.message.slice(0,300);
        throw error;
      }finally{
        step.end=new Date().toISOString();step.elapsed=Date.now()-begin;
        console.log(step.id,step.state,step.elapsed+"ms");
        writeReceipt(dir,doc);
      }
    }
    doc.result="PASS";doc.finishedAt=new Date().toISOString();
    if(scope==="release")doc.release="LOCAL_PASS";
    writeReceipt(dir,doc);
    verify(dir);
    console.log(scope,"PASS",runId);
  }catch(error){
    doc.result=steps.some(x=>x.state==="BLOCKED")?"BLOCKED":"FAIL";
    doc.reason=error.message.slice(0,500);
    doc.finishedAt=new Date().toISOString();
    doc.release=scope==="release"?doc.result:"NOT_RUN";
    writeReceipt(dir,doc);
    console.error("Verification",doc.result,runId,"inspect private step log and receipt");
    process.exitCode=1;
  }
}
