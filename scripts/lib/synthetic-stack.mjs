import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync, spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { stopProcessTree } from "./bounded-process.mjs";

const password=()=>randomBytes(32).toString("hex");
async function port(){
  const socket=createServer();
  await new Promise((resolve,reject)=>socket.once("error",reject).listen(0,"127.0.0.1",resolve));
  const value=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  return value;
}

export async function isolatedDatabase(){
  const dir=path.resolve("work/synthetic");
  mkdirSync(dir,{recursive:true});
  const name="lumina-check-"+randomUUID();
  const local=mkdtempSync(path.join(dir,"run-"));
  const env={...process.env};
  for(const key of Object.keys(env)){
    if(/DATABASE|SECRET|PASSWORD|TOKEN|WEBHOOK|ENCRYPTION|ADMIN_|API_KEY|^QA_|^APP_URL|^OBJECT_STORAGE/.test(key))delete env[key];
  }
  const run=(command,args,vars=env,timeout=30000)=>{
    const r=spawnSync(command,args,{env:vars,encoding:"utf8",windowsHide:true,timeout,maxBuffer:8*1024*1024});
    if(r.error||r.status!==0)throw Error(command+" failed "+(r.error?.code??r.status)+" "+r.stderr?.slice(-1200));
    return r.stdout.trim();
  };
  let cid;
  function dispose(){
    if(cid && /^[a-f0-9]{64}$/.test(cid))run("docker",["stop","--time","3",cid]);
    if(path.dirname(local)===dir && path.basename(local).startsWith("run-"))rmSync(local,{recursive:true,force:true});
  }
  try{
    const admin=password(),dbName="lumina_research_test";
    cid=run("docker",["run","--detach","--rm","--pull=never","--name",name,"--label","com.lumina.crm.test=verification",
      "--publish","127.0.0.1::5432","--tmpfs","/var/lib/postgresql:rw,noexec,nosuid,size=768m",
      "--env","POSTGRES_DB="+dbName,"--env","POSTGRES_PASSWORD","postgres:18.7-trixie"],{...env,POSTGRES_PASSWORD:admin});
    assert.match(cid,/^[a-f0-9]{64}$/);
    const dbPort=run("docker",["inspect","--format",'{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}',cid]);
    assert.match(dbPort,/^\d+$/);
    const url=(role,pw)=>`postgresql://`+role+":"+pw+"@127.0.0.1:"+dbPort+"/"+dbName;
    for(const role of ["APP","SYSTEM","WORKER","MIGRATOR","BACKUP"]){
      const pw=password();
      env["CRM_"+role+"_DB_PASSWORD"]=pw;
      env[role==="APP"?"DATABASE_URL":role==="MIGRATOR"?"MIGRATION_DATABASE_URL":role+"_DATABASE_URL"]=url("crm_"+role.toLowerCase(),pw);
    }
    for(const key of ["ALTCHA_HMAC_SECRET","LOGIN_THROTTLE_HASH_SECRET","TRUSTED_DEVICE_HASH_SECRET","TOTP_ENCRYPTION_KEY",
      "INVITATION_CREDENTIAL_ENCRYPTION_KEY","OBJECT_STORAGE_SIGNING_SECRET","EMAIL_DELIVERY_WEBHOOK_TOKEN"])env[key]=password();
    for(const key of ["MICROSOFT_365","GOOGLE_CALENDAR","EMAIL","E_SIGNATURE","ACCOUNTING","PAYMENT"])env["WEBHOOK_"+key+"_SECRET"]=password();
    Object.assign(env,{DATABASE_SSL:"false",DATABASE_ADMIN_URL:url("postgres",admin),
      APP_URL:"http://127.0.0.1:"+await port(),OBJECT_STORAGE_PROVIDER:"local",OBJECT_STORAGE_LOCAL_ROOT:path.join(local,"objects"),
      CRM_WORKSPACE_ID:"00000000-0000-4000-8000-000000000001",ADMIN_EMAIL:"admin@example.invalid",ADMIN_PASSWORD:"L!9"+password(),
      TURNSTILE_SECRET_KEY:"1x0000000000000000000000000000000AA",NEXT_PUBLIC_TURNSTILE_SITE_KEY:"1x00000000000000000000AA",
      TURNSTILE_EXPECTED_HOSTNAME:"127.0.0.1",EMAIL_DELIVERY_WEBHOOK_URL:"http://127.0.0.1:3999/delivery",
      AI_PROVIDER_ENABLED:"false",WEBHOOKS_ENABLED:"false",SSO_ENABLED:"false",SCIM_ENABLED:"false",INTEGRATION_SYNC_ENABLED:"false"});
    for(let i=0;i<30;i++){
      if(spawnSync("docker",["exec",cid,"pg_isready","-h","127.0.0.1","-U","postgres","-d",dbName],{env,timeout:3000,windowsHide:true}).status===0)break;
      await wait(300);
    }
    return {env,run,dispose};
  }catch(error){dispose();throw error;}
}
export async function productionServer(env){
  const base=env.APP_URL;
  const server=spawn(process.execPath,["node_modules/vinext/dist/cli.js","start","--port",new URL(base).port,"--hostname","127.0.0.1"],{
    env:{...env,NODE_ENV:"production"},detached:process.platform!=="win32",windowsHide:true,stdio:"inherit"
  });
  try{
    for(let i=0;i<90;i++){
      if(server.exitCode!==null)throw Error("QA server exited early");
      const response=await fetch(base+"/api/health",{signal:AbortSignal.timeout(1500)}).catch(()=>null);
      if(response?.ok)return ()=>stopProcessTree(server);
      await wait(500);
    }
    throw Error("QA health deadline exceeded");
  }catch(error){stopProcessTree(server);throw error;}
}
