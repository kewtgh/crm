import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,cpSync,rmSync,readdirSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import {pathToFileURL,fileURLToPath} from "node:url";
import {HOST_COMPATIBILITY,HOST_PATHS,sha256,maintenanceBundle} from "../deploy/libexec/lumina-host-contract.mjs";
import {inspectMaintenanceTrust,trustedUnit} from "../scripts/lib/host-trust.mjs";
const repository=fileURLToPath(new URL("..",import.meta.url));
const launcher=fileURLToPath(new URL("./fixtures/legacy-bootstrap-process.mjs",import.meta.url));
const legacy="796cc43e63784eb8891ca6420572cd563cb2ac80",target="b".repeat(40),uid=1001,invocation="f".repeat(32);
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`,clone=value=>JSON.parse(JSON.stringify(value));
const git=(args,cwd=repository)=>{const result=spawnSync("git",args,{cwd,encoding:"utf8",timeout:10000,maxBuffer:8_000_000});assert.equal(result.status,0,result.stderr);return result.stdout;};
test("only catalogued root-owned standalone maintenance and units are legacy supported",()=>{
 for(const commit of Object.keys(HOST_COMPATIBILITY.revisions)){
  const source=git(["show",`${commit}:deploy/libexec/lumina-crm-storage-maintenance.mjs`]);const profile=HOST_COMPATIBILITY.revisions[commit];
  if(!profile.bundle)assert.equal(inspectMaintenanceTrust(file=>{assert.equal(file,HOST_PATHS.program);return source;}).trust,"LEGACY_SUPPORTED");
  else{assert.throws(()=>inspectMaintenanceTrust(()=>source),/NOT_REVIEWED/);const assets=Object.fromEntries(profile.bundle.paths.map(file=>[file,git(["show",`${commit}:${file}`])])),bundle=maintenanceBundle(assets,profile.bundle.paths),files=new Map([[HOST_PATHS.program,bundle.launcher],[`${HOST_PATHS.bundles}/installed.json`,JSON.stringify({schemaVersion:1,stage:"COMPLETE",bundleDigest:bundle.digest,launcherSha256:bundle.launcherSha256})],...profile.bundle.paths.map(file=>[`${HOST_PATHS.bundles}/${bundle.digest}/${path.basename(file)}`,assets[file]])]);assert.equal(bundle.digest,profile.bundle.digest);assert.equal(inspectMaintenanceTrust(file=>{if(!files.has(file))throw Error("untrusted fixture");return files.get(file);}).trust,"LEGACY_SUPPORTED");}
  assert.throws(()=>inspectMaintenanceTrust(()=>source+"\n// unknown code"),/NOT_REVIEWED/);
  const unit=git(["show",`${commit}:deploy/systemd/lumina-crm-deploy.service`]);assert.equal(trustedUnit("lumina-crm-deploy.service",unit,"different new unit"),true);assert.equal(trustedUnit("lumina-crm-deploy.service",unit+"\nEnvironment=UNKNOWN=1","different new unit"),false);
 }
});
function handoff(){
 const request={requestId:id(1),launchId:id(2),mode:"deploy",sourceRoot:"/opt/lumina-crm/source"};
 const latest={...request,result:"BOOTSTRAP_RUNNING",stage:"target-controller-start",controllerStarted:true,deploymentId:null,applicationResult:"NOT_STARTED",migrationState:"NOT_STARTED",migrationMayHaveChanged:false,webSwitch:"NOT_STARTED",workerSwitch:"NOT_STARTED",applicationAccepted:false,finalizationComplete:false,requestArchived:false,bootstrapCommit:legacy,targetCommit:target,attempts:[{attemptId:id(3),controllerStarted:true,startedAt:"2026-10-24T00:00:00.000Z"}]};
 return{request,latest,bootstrap:clone(latest),launch:{bootstrapSource:legacy,expectedTarget:target,bootstrapPid:200},parent:{pid:200,ppid:100,uid,exe:"/usr/bin/node",argv:["/usr/bin/node",path.join("/opt/lumina-crm/source","scripts/deploy-production-bootstrap.mjs")],start:20,cgroup:"/system.slice/lumina-crm-deploy.service"},child:{pid:201,ppid:200,uid,exe:"/usr/bin/node",start:30,cgroup:"/system.slice/lumina-crm-deploy.service"},service:{mainPid:100,mainStart:10,user:"lumina-crm",activeState:"active",invocationId:invocation,controlGroup:"/system.slice/lumina-crm-deploy.service"},source:{head:target,clean:true,branch:"main",origin:"https://github.com/kewtgh/crm.git"},sourceHashes:{bootstrap:HOST_COMPATIBILITY.revisions[legacy].files["scripts/deploy-production-bootstrap.mjs"]},transition:{previousHead:legacy,fastForward:true,at:1000,parentStartedAt:0,childStartedAt:2000},stateMetadataVerified:true,unitVerified:true,lockHeld:true,uid,sourceRoot:request.sourceRoot,invocationId:invocation};
}
async function exerciseCrossCommit(t,{shallow=false,compatibleRuntime=true}={}){
 const directory=mkdtempSync(path.join(os.tmpdir(),"crm-cross-commit-"));t.after(()=>rmSync(directory,{recursive:true,force:true,maxRetries:3,retryDelay:50}));
 const oldRoot=path.join(directory,"old"),sourceRoot=path.join(directory,"target"),state=path.join(directory,"state");for(const dir of [oldRoot,state])mkdirSync(dir);
 let fixtureRepository=repository;
 if(shallow){
  fixtureRepository=path.join(directory,"ci-checkout");
  git(["init","--initial-branch=main",fixtureRepository]);
  const localOrigin=pathToFileURL(repository).href;
  git(["fetch","--no-tags","--depth=1",localOrigin,"HEAD"],fixtureRepository);
  git(["-c","core.autocrlf=false","checkout","-B","main","FETCH_HEAD"],fixtureRepository);
  git(["fetch","--no-tags","--depth=1",localOrigin,legacy],fixtureRepository);
  assert.equal(git(["rev-parse","--is-shallow-repository"],fixtureRepository).trim(),"true");
  assert.equal(git(["for-each-ref",`--contains=${legacy}`,"--format=%(refname)","refs/heads","refs/remotes"],fixtureRepository).trim(),"");
 }
 // A clone of a shallow checkout transfers advertised refs, not every separately
 // fetched historical object. Fetch the pinned commit explicitly into this fixture.
 git(["init","--initial-branch=main",sourceRoot]);
 git(["fetch","--no-tags","--depth=1",pathToFileURL(fixtureRepository).href,legacy],sourceRoot);
 git(["-c","core.autocrlf=false","checkout","-B","main","FETCH_HEAD"],sourceRoot);
 git(["remote","add","origin","https://github.com/kewtgh/crm.git"],sourceRoot);
 const archive=path.join(directory,"old.tar");git(["-c","core.autocrlf=false","archive","--format=tar",`--output=${archive}`,legacy,"scripts","deploy/libexec","package.json",".nvmrc"],fixtureRepository);
 const unpack=spawnSync("tar",["-xf",archive,"-C",oldRoot],{timeout:10000,encoding:"utf8"});assert.equal(unpack.status,0,unpack.stderr);
 const legacyVersion=readFileSync(path.join(oldRoot,".nvmrc"),"utf8").trim();
 const legacyNode=process.env.LUMINA_LEGACY_BOOTSTRAP_NODE_PATH;
 assert.ok(legacyNode&&path.isAbsolute(legacyNode),`Set LUMINA_LEGACY_BOOTSTRAP_NODE_PATH to an isolated Node ${legacyVersion} executable`);
 const probe=spawnSync(legacyNode,["--version"],{encoding:"utf8",timeout:5000,windowsHide:true});
 if(probe.error)throw probe.error;
 assert.equal(probe.status,0,probe.stderr);
 assert.equal(probe.stdout.trim(),`v${legacyVersion}`,"Historical Bootstrap executable must match its archived .nvmrc");
 cpSync(path.join(repository,"scripts/lib"),path.join(sourceRoot,"scripts/lib"),{recursive:true});cpSync(path.join(repository,"deploy/libexec"),path.join(sourceRoot,"deploy/libexec"),{recursive:true});
 if(compatibleRuntime){
  // Use the current entry code with the Bootstrap's version policy in this synthetic target.
  const contractPath=path.join(sourceRoot,"deploy/libexec/host-runtime-contract.json");
  const contract=JSON.parse(readFileSync(contractPath,"utf8"));
  const {REQUIRED_NODE_VERSION}=await import(pathToFileURL(path.join(oldRoot,"scripts/lib/deployment-runtime.mjs")).href);
  const major=Number(legacyVersion.split(".")[0]);
  contract.components.node={required:REQUIRED_NODE_VERSION,minimum:legacyVersion,maximumExclusive:`${major+1}.0.0`,supported:`Node ${major} LTS`,recommended:legacyVersion};
  writeFileSync(contractPath,JSON.stringify(contract));
 }else{
  cpSync(path.join(repository,".nvmrc"),path.join(sourceRoot,".nvmrc"));
 }
 writeFileSync(path.join(sourceRoot,"package.json"),JSON.stringify({version:"3.40.0",type:"module"}));
 const context=handoff();context.sourceRoot=sourceRoot;context.request.sourceRoot=sourceRoot;
 writeFileSync(path.join(sourceRoot,"context.json"),JSON.stringify(context));
 // Linux /proc, root-owned units and systemd observations use a platform adapter.
 // The old source, its durable bootstrap records, target SHA, child PID/PPID,
 // argv, environment, entry implementation and receipt are real, not mocked.
 const runner=`import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {runControllerEntry} from './lib/controller-entry.mjs';
import {parseTargetControllerArguments} from './lib/target-controller-source.mjs';

const state=process.env.CRM_TEST_STATE;
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const git=args=>{
 const result=spawnSync('git',args,{encoding:'utf8'});
 if(result.status!==0)throw Error(result.stderr);
 return result.stdout.trim();
};
const context=read('context.json');
context.launch=parseTargetControllerArguments(process.argv.slice(2));
context.request=read(state+'/request.json');
context.latest=read(state+'/latest.json');
context.bootstrap=read(state+'/bootstrap-'+context.request.requestId+'-'+context.latest.attempts.at(-1).attemptId+'.json');
Object.assign(context.parent,read(state+'/bootstrap-parent.json'));
Object.assign(context.child,{pid:process.pid,ppid:process.ppid,exe:process.execPath});
context.source.head=git(['rev-parse','HEAD']);
context.source.clean=git(['status','--porcelain'])==='';
context.transition.previousHead=git(['rev-parse','HEAD@{1}']);
context.transition.fastForward=git(['reflog','-1','--format=%gs']).includes(': Fast-forward');
if(process.env.LUMINA_BOOTSTRAP_ATTEMPT_ID||process.env.LUMINA_HOST_HANDOFF_NONCE)throw Error('old Bootstrap unexpectedly passed modern fields');
const receipt=await runControllerEntry({request:context.request,legacyContext:context,stateRoot:state,preflight:()=>{},validateSource:()=>{if(context.source.head!==context.launch.expectedTarget)throw Error('SHA changed');}});
writeFileSync(state+'/business-entry.json',JSON.stringify(receipt));`;
 writeFileSync(path.join(sourceRoot,"scripts/deploy-production-runner.mjs"),runner);
 git(["-c","core.autocrlf=false","add","."],sourceRoot);git(["-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","-m","fictional cross-version target"],sourceRoot);const targetSha=git(["rev-parse","HEAD"],sourceRoot).trim();git(["update-ref","refs/remotes/origin/main",targetSha],sourceRoot);git(["-c","core.autocrlf=false","reset","--hard",legacy],sourceRoot);
 const oldBootstrap=path.join(oldRoot,"scripts/deploy-production-bootstrap.mjs");
 assert.equal(sha256(readFileSync(oldBootstrap)),context.sourceHashes.bootstrap);
 if(!compatibleRuntime){
  const oldModule=await import(pathToFileURL(oldBootstrap).href);
  const currentState=path.join(directory,"current-state");mkdirSync(currentState);
  const requestPath=path.join(currentState,"request.json");writeFileSync(requestPath,JSON.stringify(context.request));
  const unexpected=()=>assert.fail("An incompatible Bootstrap must stop before updating source or spawning a controller");
  await assert.rejects(oldModule.runBootstrap({requestPath,sourceRoot,updateSource:unexpected,spawnController:unexpected}),{code:"NODE_RUNTIME_INCOMPATIBLE"});
  const latest=JSON.parse(readFileSync(path.join(currentState,"latest.json")));
  assert.equal(latest.controllerStarted,false);
  assert.equal(latest.stage,"source-validation");
  assert.equal(git(["rev-parse","HEAD"],sourceRoot).trim(),legacy);
 }
 writeFileSync(path.join(state,"request.json"),JSON.stringify(context.request));
 const child=spawnSync(legacyNode,[launcher,oldRoot,sourceRoot,state],{encoding:"utf8",timeout:20000,windowsHide:true});
 if(child.error)throw child.error;
 assert.equal(child.status,compatibleRuntime?0:1,`${child.stdout}\n${child.stderr}`);
 const entries=readdirSync(state).filter(name=>name.startsWith("legacy-entry-"));
 assert.equal(entries.length,1);
 const receipt=JSON.parse(readFileSync(path.join(state,entries[0])));
 assert.equal(receipt.handoffProtocol,0);
 assert.equal(receipt.targetCommit,targetSha);
 assert.equal(receipt.bootstrapPid,JSON.parse(readFileSync(path.join(state,"bootstrap-parent.json"))).pid);
 assert.equal(receipt.nodeVersion,`v${legacyVersion}`);
 if(compatibleRuntime){
  assert.equal(receipt.outcome,"ADMITTED");
  assert.deepEqual(JSON.parse(readFileSync(path.join(state,"business-entry.json"))),receipt);
 }else{
  assert.equal(receipt.outcome,"REJECTED");
  assert.equal(receipt.code,"NODE_RUNTIME_INCOMPATIBLE");
  assert.equal(receipt.businessEffects,"NOT_STARTED");
  assert.ok(!readdirSync(state).includes("business-entry.json"));
 }
}
test("genuine 796cc43 Bootstrap launches the current entry code with a compatible target runtime policy",exerciseCrossCommit);
test("shallow CI checkout retains separately fetched legacy objects through real cross-commit handoff",t=>exerciseCrossCommit(t,{shallow:true}));
test("old Bootstrap and current controller fail closed on incompatible Node versions",t=>exerciseCrossCommit(t,{compatibleRuntime:false}));
