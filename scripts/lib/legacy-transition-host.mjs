import {spawnSync} from "node:child_process";
import {readFileSync,lstatSync,realpathSync,readdirSync,existsSync,mkdirSync,renameSync,openSync,writeFileSync,closeSync,fsyncSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {HOST_PATHS,HOST_COMPATIBILITY,sha256} from "../../deploy/libexec/lumina-host-contract.mjs";
import {hostLocksHeld} from "../../deploy/libexec/lumina-host-upgrade.mjs";
import {collectHostSnapshot} from "./host-preflight.mjs";
import {assessLegacyTransition,assertLegacyArchiveComplete,deploymentServiceInactive,historicalManagerExit,journalTimestampUs} from "./legacy-transition-archive.mjs";
import {verifiedEarlyArchives} from "./early-request-archive.mjs";
import {terminalRequestIsArchived} from "./deployment-finalization.mjs";

export const TRANSITION_EVIDENCE_ROOT="/etc/lumina-crm/transition-evidence";
const unit="lumina-crm-deploy.service";
const uuid=value=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value??"");
export function hostRead(command,args,options={}){
 const result=spawnSync(command,args,{encoding:"utf8",timeout:10000,maxBuffer:8_000_000,windowsHide:true,...options});
 if(result.error||result.status!==0)throw new Error("TRANSITION_OBSERVATION_FAILED");return result.stdout;
}
export function trustedRead(file,uid){
 const meta=lstatSync(file);if(!meta.isFile()||meta.isSymbolicLink()||meta.uid!==uid||(meta.mode&0o022)!==0||realpathSync(file)!==file)throw new Error("TRANSITION_FILE_METADATA_INVALID");
 return readFileSync(file,"utf8");
}
export function durableText(file,text,{exclusive=false}={}){
 const temp=exclusive?file:`${file}.pending-${process.pid}`;
 const fd=openSync(temp,"wx",0o600);try{writeFileSync(fd,text);fsyncSync(fd);}finally{closeSync(fd);}
 if(!exclusive)renameSync(temp,file);
 if(process.platform!=="win32"){const directory=openSync(path.dirname(file),"r");try{fsyncSync(directory);}finally{closeSync(directory);}}
}
export function serviceObservation(run=hostRead){
 const fields=Object.fromEntries(run("/usr/bin/systemctl",["show",unit,"--property=ActiveState,Result,ExecMainStatus,InvocationID","--no-pager"]).trim().split(/\r?\n/).map(line=>{const at=line.indexOf("=");return[line.slice(0,at),line.slice(at+1)];}));
 // These are current observations retained for diagnostics, not historical proof.
 return{activeState:fields.ActiveState,result:fields.Result,execMainStatus:fields.ExecMainStatus,invocationId:fields.InvocationID};
}
export function captureTransitionJournal(invocationId,toolSha256,{run=hostRead}={}){
 if(!/^[0-9a-f]{32}$/.test(invocationId??""))throw new Error("TRANSITION_INVOCATION_INVALID");
 const entries=new Map();
 // Service stdout credentials can belong to its parent. The manager exit event has
 // UNIT/INVOCATION_ID, rather than the service's trusted _SYSTEMD_INVOCATION_ID.
 for(const filter of [`_SYSTEMD_INVOCATION_ID=${invocationId}`,`INVOCATION_ID=${invocationId}`]){
  const text=run("/usr/bin/journalctl",["--no-pager","--all","--output=json",filter]);
  for(const line of text.trim().split("\n").filter(Boolean)){const entry=JSON.parse(line);if(!entry.__CURSOR)throw new Error("TRANSITION_JOURNAL_CURSOR_MISSING");const prior=entries.get(entry.__CURSOR);if(prior&&JSON.stringify(prior)!==JSON.stringify(entry))throw new Error("TRANSITION_JOURNAL_CONFLICT");entries.set(entry.__CURSOR,entry);}
 }
 const records=[...entries.values()];if(records.some(value=>journalTimestampUs(value.__REALTIME_TIMESTAMP)===null))throw new Error("TRANSITION_JOURNAL_TIMESTAMP_INVALID");
 const historicalExit=historicalManagerExit({invocationId,entries:records});if(!historicalExit)throw new Error("TRANSITION_HISTORICAL_MANAGER_EXIT_UNVERIFIED");
 records.sort((a,b)=>{const left=journalTimestampUs(a.__REALTIME_TIMESTAMP),right=journalTimestampUs(b.__REALTIME_TIMESTAMP);return left<right?-1:left>right?1:0;});
 return{schemaVersion:1,rootAttested:true,complete:true,invocationId,toolSha256,entries:records,historicalExit,service:serviceObservation(run)};
}
export function transitionCasePath(requestId,stateRoot=HOST_PATHS.state){if(!uuid(requestId))throw new Error("TRANSITION_REQUEST_INVALID");return path.join(stateRoot,`legacy-transition-${requestId}`);}
export function assertNoIncompleteLegacyArchives(stateRoot=HOST_PATHS.state){
 for(const name of readdirSync(stateRoot).filter(name=>name.startsWith("legacy-transition-"))){
  if(!/^legacy-transition-[0-9a-f-]{36}$/.test(name))throw new Error("LEGACY_TRANSITION_FINALIZATION_REQUIRED");
  const directory=path.join(stateRoot,name),meta=lstatSync(directory);if(!meta.isDirectory()||meta.isSymbolicLink()||meta.uid!==process.getuid?.()||(meta.mode&0o077)!==0||realpathSync(directory)!==directory)throw new Error("LEGACY_TRANSITION_FINALIZATION_REQUIRED");
  const ledger=JSON.parse(trustedRead(`${directory}/ledger.json`,meta.uid));
  assertLegacyArchiveComplete(ledger,{requestId:name.slice(18),archivedRequest:trustedRead(`${directory}/request.archived.json`,meta.uid),originalRequest:trustedRead(`${directory}/original-request.json`,meta.uid),originalLatest:trustedRead(`${directory}/original-latest.json`,meta.uid),evidence:trustedRead(`${directory}/evidence.json`,meta.uid)});
 }
}
export function assertNoIncompleteSourceAdoptions(stateRoot=HOST_PATHS.state,{except=null}={}){for(const name of readdirSync(stateRoot).filter(name=>/^source-adoption-.*\.json$/.test(name)&&name!==except)){const value=JSON.parse(trustedRead(path.join(stateRoot,name),process.getuid()));if(value.schemaVersion!==1||value.stage!=="COMPLETE")throw new Error("SOURCE_ADOPTION_FINALIZATION_REQUIRED");}}

function observeTransitionRuntime(isolated,run,uid){
 const runtime={isolated,uid};
 const env={PATH:"/usr/bin:/bin",DOCKER_HOST:`unix:///run/user/${uid}/docker.sock`,DOCKER_CONFIG:HOST_PATHS.dockerConfig,BUILDX_CONFIG:HOST_PATHS.buildxConfig};
 if(isolated)for(const name of ["web","worker"]){
  const ids=run("/usr/bin/docker",["ps","--all","--quiet","--no-trunc","--filter","label=com.docker.compose.project=lumina-crm","--filter",`label=com.docker.compose.service=${name}`],{env}).trim().split(/\s+/);
  if(ids.length!==1||!/^[0-9a-f]{64}$/.test(ids[0]))throw new Error("TRANSITION_RUNTIME_IDENTITY_AMBIGUOUS");
  const values=JSON.parse(run("/usr/bin/docker",["container","inspect",ids[0]],{env}));
  if(values.length!==1||values[0].Id!==ids[0])throw new Error("TRANSITION_RUNTIME_INSPECTION_INVALID");
  const value=values[0];
  runtime[name]={image:value.Config.Image,imageId:value.Image,state:value.State.Status,health:value.State.Health?.Status,project:value.Config.Labels?.["com.docker.compose.project"],revision:value.Config.Labels?.["org.opencontainers.image.revision"],createdAt:value.Created};
 }
 return runtime;
}

export function runtimeAdoptionEvidence({source,version,stateRoot=HOST_PATHS.state,run=hostRead,uid=process.getuid(),read=file=>trustedRead(file,uid)}){
 if(lstatSync(path.join(stateRoot,"request.json"),{throwIfNoEntry:false}))throw new Error("TRANSITION_PENDING_REQUEST_MUST_BE_AUDITED_FIRST");
 const service=run("/usr/bin/systemctl",["show",unit,"--property=LoadState,ActiveState,MainPID,ControlPID","--no-pager"]);
 const jobs=run("/usr/bin/systemctl",["list-jobs","--no-legend","--no-pager"]);
 if(!/^LoadState=loaded\r?$/m.test(service)||!/^ActiveState=(inactive|failed)\r?$/m.test(service)||
    !/^MainPID=0\r?$/m.test(service)||!/^ControlPID=0\r?$/m.test(service)||
    jobs.split(/\r?\n/).some(line=>line.trim().split(/\s+/)[1]===unit))throw new Error("TRANSITION_SERVICE_ACTIVE_OR_QUEUED");

 const acceptedText=read(path.join(stateRoot,"last-success.json")),accepted=JSON.parse(acceptedText);
 const latestText=read(path.join(stateRoot,"latest.json")),latest=JSON.parse(latestText);
 const isAcceptedImage=value=>typeof value==="string"&&/^[a-z0-9][a-z0-9./_-]*:[0-9a-f]{40}$/.test(value)&&value.endsWith(`:${source}`);
 if(accepted?.commit!==source||accepted.version!==version||!uuid(accepted.requestId)||
    !Number.isFinite(Date.parse(accepted.acceptedAt))||!isAcceptedImage(accepted.currentImage)||
    !isAcceptedImage(accepted.operationsImage))throw new Error("TRANSITION_ACCEPTED_BASELINE_INVALID");

 const archives=verifiedEarlyArchives(stateRoot,file=>JSON.parse(read(file)));
 const earlyArchived=["BOOTSTRAP_FAILED","CONTROLLER_REJECTED"].includes(latest?.result)&&
    archives.some(value=>value.request?.requestId===latest.requestId&&value.request.mode===latest.mode);
 if(!earlyArchived){
  if(!latest||!["SUCCESS","RECOVERED","ROLLBACK_OK","FAILED","FAILED_ROLLED_BACK"].includes(latest.result)||
    !uuid(latest.requestId)||!/^[0-9TZ-]+[0-9a-f-]*$/.test(latest.deploymentId??""))throw new Error("TRANSITION_DEPLOYMENT_NOT_FINALIZED");
  const archive=path.join(stateRoot,`request-${latest.deploymentId}.json`);
  if(latest.requestArchivePath!==archive||!terminalRequestIsArchived({latest,requestExists:false,archivedRequest:JSON.parse(read(archive))}))throw new Error("TRANSITION_DEPLOYMENT_NOT_FINALIZED");
 }

 // The caller requires full preflight before reaching this CRM-only Docker readback.
 const runtime=observeTransitionRuntime(true,run,uid);
 for(const service of [runtime.web,runtime.worker]){
  if(service.project!=="lumina-crm"||service.image!==accepted.currentImage||service.revision!==source||
    service.state!=="running"||service.health!=="healthy"||!/^sha256:[0-9a-f]{64}$/.test(service.imageId))throw new Error("TRANSITION_ACCEPTED_RUNTIME_INVALID");
 }
 if(runtime.web.imageId!==runtime.worker.imageId)throw new Error("TRANSITION_ACCEPTED_RUNTIME_INVALID");
 return{acceptedSha256:sha256(acceptedText),latestSha256:sha256(latestText),imageId:runtime.web.imageId};
}

export function collectTransitionEvidence({requestId,invocationId,toolSha256,run=hostRead,uid=process.getuid?.()}){
 const caseRoot=transitionCasePath(requestId),state=HOST_PATHS.state;
 const read=file=>trustedRead(file,uid),json=file=>JSON.parse(read(file));
 const rawRequest=read(existsSync(`${state}/request.json`)?`${state}/request.json`:`${caseRoot}/request.archived.json`),rawLatest=read(`${state}/latest.json`),request=JSON.parse(rawRequest),latest=JSON.parse(rawLatest);
 if(request.requestId!==requestId||!uuid(latest.attempts?.at(-1)?.attemptId))throw new Error("TRANSITION_REQUEST_IDENTITY_INVALID");
 const bootstrap=json(`${state}/bootstrap-${requestId}-${latest.attempts.at(-1).attemptId}.json`),accepted=json(`${state}/last-success.json`);
 if(!/^[0-9a-f]{32}$/.test(invocationId??""))throw new Error("TRANSITION_INVOCATION_INVALID");
 const directory=lstatSync(TRANSITION_EVIDENCE_ROOT);if(!directory.isDirectory()||directory.isSymbolicLink()||directory.uid!==0||(directory.mode&0o022)!==0||realpathSync(TRANSITION_EVIDENCE_ROOT)!==TRANSITION_EVIDENCE_ROOT)throw new Error("TRANSITION_ROOT_ATTESTATION_DIRECTORY_INVALID");
 const journal=JSON.parse(trustedRead(`${TRANSITION_EVIDENCE_ROOT}/${invocationId}.json`,0));
 if(journal.invocationId!==invocationId||journal.schemaVersion!==1||journal.toolSha256!==toolSha256)throw new Error("TRANSITION_ROOT_ATTESTATION_INVALID");
 const git=args=>run("git",args,{cwd:HOST_PATHS.source});
 const show=(commit,file)=>{if(!/^[0-9a-f]{40}$/.test(commit??""))throw new Error("TRANSITION_SOURCE_INVALID");return git(["show",`${commit}:${file}`]);};
 const old=show(latest.bootstrapCommit,"scripts/deploy-production-bootstrap.mjs"),runner=show(latest.targetCommit,"scripts/deploy-production-runner.mjs"),entry=show(latest.targetCommit,"scripts/lib/controller-entry.mjs");
 const sourceProof={bootstrap:sha256(old),runner:sha256(runner),entry:sha256(entry),guardBeforeBusiness:runner.indexOf("await productionControllerEntry();")>0&&runner.indexOf("await productionControllerEntry();")<runner.indexOf("mkdirSync(")&&entry.indexOf("controllerEntryIdentity(request,environment),file=")>0};
 const inventory={inventoryComplete:true,journals:[],logs:[],admittedEntries:[],conflictingHistory:[]};
 for(const name of readdirSync(state).filter(value=>value.endsWith(".json"))){
  const value=json(`${state}/${name}`);if(value.requestId!==requestId)continue;
  if(value.deploymentId)inventory.journals.push(name);
  if(value.outcome==="ADMITTED")inventory.admittedEntries.push(name);
  if(value.controllerStarted&&name!=="latest.json"&&name!==`bootstrap-${requestId}-${latest.attempts.at(-1).attemptId}.json`)inventory.conflictingHistory.push(name);
 }
 // A runner creates an exclusive deployment log before its journal. Inventory all
 // logs created during/after this attempt, including empty files and unknown IDs.
 const since=Date.parse(latest.attempts.at(-1).startedAt);
 for(const name of readdirSync("/var/log/lumina-crm/deployments")){const file=`/var/log/lumina-crm/deployments/${name}`,meta=lstatSync(file);if(!meta.isFile()||meta.isSymbolicLink())throw new Error("TRANSITION_LOG_INVENTORY_INVALID");if(meta.birthtimeMs>=since||meta.mtimeMs>=since)inventory.logs.push(name);}
 const runtime=observeTransitionRuntime(collectHostSnapshot().isolated,run,uid);
 const service=serviceObservation(run),serviceActive=!deploymentServiceInactive(service);
 return{request,latest,bootstrap,accepted,journal,sourceProof,state:inventory,runtime,service,serviceActive,rawRequest,rawLatest,toolSha256};
}
export function fileArchiveOperations(options){
 const stateRoot=options.stateRoot??HOST_PATHS.state,caseRoot=transitionCasePath(options.requestId,stateRoot),uid=options.uid??process.getuid(),requestPath=path.join(stateRoot,"request.json");
 const read=options.read??(file=>trustedRead(file,uid));
 const assertCase=options.verifyDirectory??(()=>{const meta=lstatSync(caseRoot);if(!meta.isDirectory()||meta.isSymbolicLink()||meta.uid!==uid||(meta.mode&0o077)!==0||realpathSync(caseRoot)!==caseRoot)throw new Error("TRANSITION_CASE_INVALID");});
 const once=(name,text)=>{const file=`${caseRoot}/${name}`;if(existsSync(file)){if(read(file)!==text)throw new Error("TRANSITION_ORIGINAL_CHANGED");}else durableText(file,text,{exclusive:true});};
 const verifyArchive=ledger=>{if(existsSync(requestPath)||sha256(read(`${caseRoot}/request.archived.json`))!==ledger.plan.requestSha256||sha256(read(`${caseRoot}/original-request.json`))!==ledger.plan.requestSha256||sha256(read(`${caseRoot}/original-latest.json`))!==ledger.plan.latestSha256||sha256(read(path.join(stateRoot,"latest.json")))!==ledger.plan.latestSha256)throw new Error("TRANSITION_ARCHIVE_NOT_VERIFIED");};
 return{exclusive:options.exclusive??(async operation=>{if(!hostLocksHeld([HOST_PATHS.admissionLock,HOST_PATHS.deployLock,HOST_PATHS.maintenanceLock]))throw new Error("TRANSITION_LOCK_REQUIRED");return operation();}),collect:options.collect??(()=>collectTransitionEvidence(options)),readLedger:()=>{if(!existsSync(caseRoot))return null;assertCase();return existsSync(`${caseRoot}/ledger.json`)?JSON.parse(read(`${caseRoot}/ledger.json`)):null;},persist:ledger=>{if(!existsSync(caseRoot))mkdirSync(caseRoot,{mode:0o700});assertCase();durableText(`${caseRoot}/ledger.json`,`${JSON.stringify(ledger)}\n`);},saveOriginals:evidence=>{once("original-request.json",evidence.rawRequest);once("original-latest.json",evidence.rawLatest);once("evidence.json",`${JSON.stringify(evidence)}\n`);},renameRequestOnce:evidence=>{if(existsSync(`${caseRoot}/request.archived.json`)){if(existsSync(requestPath))throw new Error("TRANSITION_ARCHIVE_COLLISION");return;}if(read(requestPath)!==evidence.rawRequest)throw new Error("TRANSITION_REQUEST_CHANGED");renameSync(requestPath,`${caseRoot}/request.archived.json`);if(process.platform!=="win32")for(const directory of [caseRoot,stateRoot]){const fd=openSync(directory,"r");try{fsyncSync(fd);}finally{closeSync(fd);}}},verifyArchive};
}
export function transitionToolHash(sourceRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../.."),{runtimeAdoption=false}={}){
 const files=["scripts/deploy-legacy-transition.mjs","scripts/lib/legacy-transition-host.mjs","scripts/lib/legacy-transition-archive.mjs","deploy/libexec/host-compatibility-catalog.json","scripts/lib/host-preflight.mjs","scripts/lib/host-capabilities.mjs","scripts/lib/host-trust.mjs","scripts/lib/docker-build-proxy.mjs","scripts/lib/deployment-runtime.mjs","deploy/libexec/lumina-host-contract.mjs","deploy/libexec/lumina-host-upgrade.mjs","deploy/libexec/host-runtime-contract.json"];
 const read=file=>readFileSync(file);
 if(!runtimeAdoption)return sha256(JSON.stringify(Object.fromEntries(files.map(file=>[file,sha256(read(path.join(sourceRoot,file)))]))));
 files.push("scripts/lib/early-request-archive.mjs","scripts/lib/deployment-finalization.mjs","scripts/lib/deployment-recovery.mjs","scripts/lib/controller-entry.mjs","scripts/lib/legacy-handoff.mjs","scripts/lib/target-controller-source.mjs","scripts/lib/rootless-docker.mjs");
 const checked=new Set();
 const entries=files.map(file=>{
  const absolute=path.join(sourceRoot,file);
  for(let directory=path.dirname(absolute);!checked.has(directory);directory=path.dirname(directory)){
   const meta=lstatSync(directory);
   if(!meta.isDirectory()||meta.uid!==0||(meta.mode&0o022)!==0||realpathSync(directory)!==directory)throw new Error("TRANSITION_STAGING_DIRECTORY_UNTRUSTED");
   checked.add(directory);
  }
  return[file,sha256(trustedRead(absolute,0))];
 });
 return sha256(JSON.stringify(Object.fromEntries(entries)));
}
export function describeTransitionFailure(error){
 const capabilities=error.code==="HOST_PREFLIGHT_FAILED"?error.diagnostics?.diagnostics?.find(row=>row.component==="docker.capabilities")?.current?.results:null;
 return{error:error.message,missing:error.assessment?.missing??[],failed:error.assessment?.failed??[],...(Array.isArray(capabilities)?{hostCapabilities:capabilities}:{}),remediation:error.code==="HOST_PREFLIGHT_FAILED"?"Resolve the listed blocking host/probe checks using the new reviewed tool. Parsing or output-format errors do not establish a missing host capability; do not alter approval hashes or completed archives.":"Preserve all evidence. Obtain an independent operator audit if invocation logs, immutable source proof or accepted runtime observations cannot prove absence of business effects."};
}
export {assessLegacyTransition,HOST_COMPATIBILITY};
