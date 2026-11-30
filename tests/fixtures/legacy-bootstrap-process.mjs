import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {writeFileSync} from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";

const [oldRoot,sourceRoot,state] = process.argv.slice(2);
const bootstrap = await import(pathToFileURL(path.join(oldRoot,"scripts/deploy-production-bootstrap.mjs")).href);
writeFileSync(path.join(state,"bootstrap-parent.json"),JSON.stringify({
  pid:process.pid,exe:process.execPath,
  argv:[process.execPath,path.join(sourceRoot,"scripts/deploy-production-bootstrap.mjs")],
}));

process.exitCode = await bootstrap.runBootstrap({
  requestPath:path.join(state,"request.json"),
  sourceRoot,
  updateSource:options=>bootstrap.updateSourceAndResolveTarget({...options,git:async args=>{
    // The fixture already has its target at origin/main.
    if(args[0]==="fetch")return "";
    const result=spawnSync("git",args,{cwd:sourceRoot,encoding:"utf8",timeout:10000});
    assert.equal(result.status,0,result.stderr);
    return result.stdout.trim();
  }}),
  spawnController:options=>bootstrap.spawnTargetController({
    ...options,nodePath:process.execPath,environment:{...process.env,CRM_TEST_STATE:state},
  }),
});
