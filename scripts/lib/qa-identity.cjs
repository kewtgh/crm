/* eslint-disable @typescript-eslint/no-require-imports */
const path=require("node:path");
const fs=require("node:fs");
const crypto=require("node:crypto");
const {spawnSync}=require("node:child_process");
const {playwrightCoreVersion}=require("./chromium-runtime-path.cjs");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
function commandValue(command,args){const result=spawnSync(command,args,{encoding:"utf8",timeout:10_000});return result.status===0?result.stdout.trim():"unavailable";}
function buildHash(){const root=[path.resolve("dist"),path.resolve(".next")].find(candidate=>fs.existsSync(candidate));if(!root)return"unavailable";const files=[];const visit=(directory)=>{for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const target=path.join(directory,entry.name);if(entry.isDirectory())visit(target);else if(entry.isFile())files.push(target);}};visit(root);const hash=crypto.createHash("sha256");for(const file of files.sort()){hash.update(path.relative(root,file).replaceAll("\\","/"));hash.update(fs.readFileSync(file));}return hash.digest("hex");}
function sourceFingerprint(){const listed=spawnSync("git",["ls-files","--cached","--others","--exclude-standard","-z"],{encoding:"utf8",timeout:10_000});if(listed.status!==0)return"unavailable";const hash=crypto.createHash("sha256");const sourceFiles=listed.stdout.split("\0").filter(Boolean).map(relative=>relative.replaceAll("\\","/")).filter(relative=>!relative.startsWith("docs/")&&!relative.endsWith(".md")).sort();for(const relative of sourceFiles){const file=path.resolve(relative);hash.update(relative);hash.update(fs.existsSync(file)&&fs.statSync(file).isFile()?fs.readFileSync(file):"MISSING");}return hash.digest("hex");}
function candidate(baseUrl,actionTimeoutMs=12000){
const migrationHead=fs.readdirSync(path.resolve("db/migrations")).filter(name=>name.endsWith(".sql")).sort().at(-1)?.replace(/\.sql$/,'')||"unavailable";
const appVersion=JSON.parse(fs.readFileSync(path.resolve("package.json"),"utf8")).version;
const gitStatus=commandValue("git",["status","--porcelain=v1","--untracked-files=all"]);
const gitState=gitStatus==="unavailable"?"unavailable":gitStatus?"dirty":"clean";
if(process.env.CI==="true"&&gitState!=="clean")throw new Error(`CI browser evidence requires a clean worktree (state: ${gitState})`);

const migrations=fs.readdirSync("db/migrations").filter(name=>name.endsWith(".sql")).sort()
 .map(name=>[name,hash(fs.readFileSync(path.join("db/migrations",name)))]);
return {baseUrl,appVersion,playwrightCoreVersion,actionTimeoutMs,gitSha:commandValue("git",["rev-parse","HEAD"]),
 gitTree:commandValue("git",["rev-parse","HEAD^{tree}"]),gitState,gitStatusDigest:hash(gitStatus),
 sourceFingerprint:sourceFingerprint(),migrationHead,migrationCount:migrations.length,
 migrationDigest:hash(JSON.stringify(migrations)),buildHash:buildHash(),node:process.version};
}
module.exports={candidate,hash,buildHash};
