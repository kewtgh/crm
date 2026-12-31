import { spawnSync } from "node:child_process";
import { dbEntries, nodeGroups, validateGroups } from "../tests/suites/registry.mjs";

const [, , name, ...forward] = process.argv;
validateGroups();
function run([exe, ...argv], extra=[]){
  const result=spawnSync(exe==="node"?process.execPath:exe,[...argv,...extra],{stdio:"inherit",windowsHide:true});
  if(result.error)throw result.error;
  if(result.status!==0)process.exit(result.status??1);
}
if(Object.hasOwn(dbEntries,name)){
  run(dbEntries[name].split(" "),forward);
}else{
  if(!Object.hasOwn(nodeGroups,name))throw Error("Unknown test group");
  if(name==="test:raw")run(["node",process.env.npm_execpath,"run","build:raw"]);
  for(const args of nodeGroups[name])run(["node",...args],forward);
}
