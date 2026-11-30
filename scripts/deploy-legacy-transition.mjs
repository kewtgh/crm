#!/usr/bin/env node
// Independently reviewed repair CLI. It may run from a staging checkout: it never
// imports or executes target-commit programs and never starts application services.
import {existsSync,lstatSync,mkdirSync,realpathSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {HOST_PATHS,HOST_COMPATIBILITY,sha256} from "../deploy/libexec/lumina-host-contract.mjs";
import {hostLocksHeld,reexecWithHostLocks} from "../deploy/libexec/lumina-host-upgrade.mjs";
import {assertDeploymentRuntime} from "./lib/deployment-runtime.mjs";
import {assertHostPreflight,HOST_MAINTENANCE_LOCKS,readStaticHostTarget} from "./lib/host-preflight.mjs";
import {legacyTransitionPlan,archiveLegacyTransition} from "./lib/legacy-transition-archive.mjs";
import {TRANSITION_EVIDENCE_ROOT,hostRead,trustedRead,durableText,captureTransitionJournal,transitionToolHash,collectTransitionEvidence,fileArchiveOperations,assertNoIncompleteLegacyArchives,assertNoIncompleteSourceAdoptions,describeTransitionFailure,runtimeAdoptionEvidence,serviceObservation} from "./lib/legacy-transition-host.mjs";

const entry=fileURLToPath(import.meta.url),root=path.resolve(path.dirname(entry),"..");
const runtimeSource="03a6e5839a670c8e450d6887c949e36984876eec";
const firstRuntimeTarget="8bb68a26823ef319fb5001a9a8efc4fe06ebb6c3";
const runtimeAdoptionKind="V1_RUNTIME_ADOPTION";
const readRuntimeBaseline=()=>runtimeAdoptionEvidence({source:runtimeSource,version:"3.47.0"});
const sourceGit=args=>hostRead("git",args,{cwd:HOST_PATHS.source}).trim();
const cleanStatusArgs=["status","--porcelain","--untracked-files=all"];

export async function sourceAdoptionPlan({target,toolSha256,run=hostRead,preflight=assertHostPreflight,executionLockHeld=false,runtimeAdoption=false,readBaseline=readRuntimeBaseline}){
 if(!/^[0-9a-f]{40}$/.test(target??""))throw new Error("TRANSITION_TARGET_INVALID");
 const git=args=>run("git",args,{cwd:HOST_PATHS.source}).trim();
 const before=git(["rev-parse","HEAD"]);
 if(git(["branch","--show-current"])!=="main"||!["git@github.com:kewtgh/crm.git","https://github.com/kewtgh/crm.git"].includes(git(["remote","get-url","origin"]))||git(cleanStatusArgs))throw new Error("TRANSITION_SOURCE_NOT_CLEAN_APPROVED_MAIN");
 if(runtimeAdoption){
  if(before!==runtimeSource&&before!==target)throw new Error("TRANSITION_RUNTIME_SOURCE_NOT_AUDITED");
  if(git(["rev-parse","--show-toplevel"])!==HOST_PATHS.source)throw new Error("TRANSITION_RUNTIME_SOURCE_PATH_INVALID");
  if(git(["rev-parse","origin/main"])!==target)throw new Error("TRANSITION_RUNTIME_TARGET_NOT_FROZEN_MAIN");
  git(["merge-base","--is-ancestor",firstRuntimeTarget,target]);
 }else if(before!==target&&!Object.hasOwn(HOST_COMPATIBILITY.revisions,before))throw new Error("TRANSITION_SOURCE_NOT_AUDITED");
 git(["merge-base","--is-ancestor",before,target]);git(["merge-base","--is-ancestor",target,"origin/main"]);
 const staticTarget=await readStaticHostTarget((args)=>run("git",args,{cwd:HOST_PATHS.source}),target);
 if(!staticTarget.contract.controlPlane?.supportedHandoffProtocols?.includes(2))throw new Error("TRANSITION_TARGET_PROTOCOL_UNSUPPORTED");
 const report=preflight({target:staticTarget,executionLockHeld,...(runtimeAdoption?{requireHostLocks:true}:{})});
 const body={schemaVersion:1,kind:runtimeAdoption?runtimeAdoptionKind:"SOURCE_ONLY_ADOPTION",before,target,toolSha256,contractSha256:sha256(JSON.stringify(staticTarget.contract)),bundleDigest:staticTarget.bundle.digest};
 if(runtimeAdoption){
  const {node,npm}=staticTarget.contract.components;
  const current=component=>report.diagnostics.find(row=>row.component===component);
  if(node.required!==">=26.13.1 <27"||npm.required!==">=12.2.3 <13"||
     current("node")?.normalized!=="26.13.1"||current("npm")?.normalized!=="12.2.3")throw new Error("TRANSITION_RUNTIME_PAIR_MISMATCH");
  if(current("maintenance.bundle")?.current?.digest!==body.bundleDigest)throw new Error("TRANSITION_RUNTIME_MAINTENANCE_BUNDLE_MISMATCH");
  body.acceptedBaseline=readBaseline();
 }
 return{...body,approvalSha256:sha256(JSON.stringify(body))};
}

export function applySourceAdoption({plan,approval,prior,persist,git=sourceGit,readBaseline=readRuntimeBaseline}){
 let ledger=prior;
 const runtimeAdoption=plan.kind===runtimeAdoptionKind;
 if(prior){
  const {approvalSha256,...body}=prior.plan;
  if(prior.schemaVersion!==1||sha256(JSON.stringify(body))!==approvalSha256||!["APPROVED","FAST_FORWARD_INTENT","COMPLETE"].includes(prior.stage))throw new Error("TRANSITION_ADOPTION_LEDGER_INVALID");
  const fresh={...plan};
  delete fresh.approvalSha256;
  if(approvalSha256!==approval||![body.before,body.target].includes(plan.before)||
     JSON.stringify({...fresh,before:body.before})!==JSON.stringify(body)||
     (runtimeAdoption&&body.before!==runtimeSource)||
     (prior.stage==="COMPLETE"&&plan.before!==plan.target)||
     (prior.stage==="APPROVED"&&plan.before!==body.before))throw new Error("TRANSITION_ADOPTION_RESUME_CONFLICT");
 }else{
  if(approval!==plan.approvalSha256)throw new Error("TRANSITION_ADOPTION_APPROVAL_REQUIRED");
  if(runtimeAdoption&&plan.before===plan.target)throw new Error("TRANSITION_RUNTIME_SOURCE_ALREADY_ADOPTED");
  ledger={schemaVersion:1,plan,stage:"APPROVED",events:[]};
 }
 const save=stage=>{
  ledger={...ledger,stage,events:[...ledger.events,{stage,at:new Date().toISOString()}]};
  persist(ledger);
 };
 if(ledger.stage!=="COMPLETE"){
  if(git(["rev-parse","HEAD"])!==plan.before||git(cleanStatusArgs))throw new Error("TRANSITION_ADOPTION_SOURCE_CHANGED");
  if(ledger.stage!=="FAST_FORWARD_INTENT")save("FAST_FORWARD_INTENT");
  if(plan.before!==plan.target)git(["-c","core.hooksPath=/dev/null","merge","--ff-only",plan.target]);
  if(git(["rev-parse","HEAD"])!==plan.target||git(cleanStatusArgs))throw new Error("TRANSITION_ADOPTION_HEAD_MISMATCH");
  if(runtimeAdoption&&JSON.stringify(readBaseline())!==JSON.stringify(plan.acceptedBaseline))throw new Error("TRANSITION_RUNTIME_BASELINE_CHANGED");
  save("COMPLETE");
 }
 return ledger;
}

export async function main(argv=process.argv.slice(2)){
 const [action,...args]=argv,values=new Map();for(const arg of args){const match=/^--([a-z-]+)(?:=([^\s]+))?$/.exec(arg);if(!match||values.has(match[1]))throw new Error("TRANSITION_ARGUMENT_INVALID");values.set(match[1],match[2]??true);}
 if(!["journal","archive","adopt","adopt-runtime"].includes(action))throw new Error("Use journal --invocation=ID [--capture], archive --request=UUID --invocation=ID [--approve=SHA256], or adopt/adopt-runtime --target=SHA [--approve=SHA256 --operation=UUID]");
 const adoptOptions=["target","approve","operation"],runtimeAdoption=action==="adopt-runtime";
 const permitted={journal:["invocation","capture"],archive:["request","invocation","approve"],adopt:adoptOptions,"adopt-runtime":adoptOptions}[action];if([...values.keys()].some(key=>!permitted.includes(key)))throw new Error("TRANSITION_ARGUMENT_INVALID");
 if(process.platform!=="linux")throw new Error("TRANSITION_REQUIRES_LINUX");
 assertDeploymentRuntime();const uid=process.getuid(),toolSha256=transitionToolHash(root,{runtimeAdoption});
 if(action==="journal"){
  const invocationId=values.get("invocation");if(!/^[0-9a-f]{32}$/.test(invocationId??""))throw new Error("TRANSITION_INVOCATION_INVALID");
  if(!values.has("capture")){console.log(JSON.stringify({readOnly:true,invocationId,toolSha256,requiresRoot:true,output:`${TRANSITION_EVIDENCE_ROOT}/${invocationId}.json`,approval:"The operator must review this repair checkout before running journal --capture as root."},null,2));return;}
  if(uid!==0)throw new Error("TRANSITION_JOURNAL_CAPTURE_REQUIRES_ROOT");
  const journal=captureTransitionJournal(invocationId,toolSha256);if(!["failed","inactive"].includes(journal.service.activeState))throw new Error("TRANSITION_SERVICE_ACTIVE");
  if(!existsSync(TRANSITION_EVIDENCE_ROOT))mkdirSync(TRANSITION_EVIDENCE_ROOT,{mode:0o755});
  const meta=lstatSync(TRANSITION_EVIDENCE_ROOT);if(meta.uid!==0||!meta.isDirectory()||meta.isSymbolicLink()||(meta.mode&0o022)!==0||realpathSync(TRANSITION_EVIDENCE_ROOT)!==TRANSITION_EVIDENCE_ROOT)throw new Error("TRANSITION_ROOT_ATTESTATION_DIRECTORY_INVALID");
  // Evidence is not secret-free; keep root ownership and allow only the CRM group.
  // The operator provisions the directory group and grants read access separately.
  durableText(`${TRANSITION_EVIDENCE_ROOT}/${invocationId}.json`,`${JSON.stringify(journal)}\n`,{exclusive:true});
  console.log("TRANSITION_JOURNAL_CAPTURED: grant lumina-crm read-only ACL on this root-owned evidence file");return;
 }
 if(uid===0||hostRead("/usr/bin/id",["-un"]).trim()!=="lumina-crm")throw new Error("TRANSITION_REQUIRES_CRM_ACCOUNT");
 if(values.has("approve")||runtimeAdoption){
  const locks=action==="archive"||runtimeAdoption?HOST_MAINTENANCE_LOCKS:[HOST_PATHS.admissionLock,HOST_PATHS.deployLock];
  const status=reexecWithHostLocks(locks,entry,argv);if(status!==null){process.exitCode=status;return;}
  if(!hostLocksHeld(locks))throw new Error("TRANSITION_LOCK_REQUIRED");
 }
 if(action==="archive"){
  const options={requestId:values.get("request"),invocationId:values.get("invocation"),toolSha256},evidence=collectTransitionEvidence(options),plan=legacyTransitionPlan(evidence);
  if(!values.has("approve")){console.log(JSON.stringify(plan,null,2));return;}
  console.log(JSON.stringify(await archiveLegacyTransition({plan,approval:values.get("approve"),operations:fileArchiveOperations(options)}),null,2));return;
 }
 if(lstatSync(`${HOST_PATHS.state}/request.json`,{throwIfNoEntry:false}))throw new Error("TRANSITION_PENDING_REQUEST_MUST_BE_AUDITED_FIRST");
 const operation=values.get("operation");
 if((values.has("approve")||values.has("operation"))&&(!values.has("approve")||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(operation??"")))throw new Error("TRANSITION_OPERATION_UUID_REQUIRED");
 const filename=operation?`source-adoption-${operation}.json`:null;
 assertNoIncompleteLegacyArchives();assertNoIncompleteSourceAdoptions(HOST_PATHS.state,{except:filename});
 if(!runtimeAdoption&&!["failed","inactive"].includes(serviceObservation().activeState))throw new Error("TRANSITION_SERVICE_ACTIVE");
 const target=values.get("target"),plan=await sourceAdoptionPlan({target,toolSha256,executionLockHeld:values.has("approve"),runtimeAdoption});
 if(!values.has("approve")){console.log(JSON.stringify(plan,null,2));return;}
 const file=path.join(HOST_PATHS.state,filename),prior=lstatSync(file,{throwIfNoEntry:false})?JSON.parse(trustedRead(file,uid)):null;
 const ledger=applySourceAdoption({plan,approval:values.get("approve"),prior,persist:value=>durableText(file,`${JSON.stringify(value)}\n`)});
 console.log(JSON.stringify({stage:ledger.stage,target,applicationDeploymentStarted:false,requestCreated:false},null,2));
}
if(process.argv[1]&&path.resolve(process.argv[1])===entry){try{await main();}catch(error){console.error(JSON.stringify(describeTransitionFailure(error)));process.exitCode=1;}}
