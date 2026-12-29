import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
const mode=process.argv[2];
assert.ok(["legacy","snapshot"].includes(mode));
const previous="7e377087ebd9a50a71dc7c95afb6bcdf76127c0c";
const git=(args,input)=>execFileSync('git',args,{maxBuffer:256*1024*1024,input});
const base='963e35c5f2d4b75dbda4bcfe11b1b1ba33de7313',tree=mode==='legacy'?previous:process.argv[3];
assert.match(tree,/^[a-f0-9]{40}$/);
const num=mode==='legacy'?172:174;
const enumerate=(rev,folder)=>git(['ls-tree','-rz',rev,...(folder?[folder]:[])]).toString().split('\0').filter(Boolean).map(l=>{
 const [meta,file]=l.split('\t'),[mode,kind,hash]=meta.split(' ');
 if(!['100644','100755'].includes(mode)||kind!=='blob'||file.split('/').some(x=>['.','..',''].includes(x)))throw Error(file);
 return {mode,hash,file}
});
const files=enumerate(tree), legacy=enumerate(mode==='legacy'?previous:base,'db/migrations').filter(x=>x.file.endsWith('.sql'));

const root=path.resolve('work/p9d',mode);
if(fs.existsSync(root)||legacy.length!==num||files.filter(x=>x.file.startsWith('db/migrations/')&&x.file.endsWith('.sql')).length!==(mode==='legacy'?num:num+1))throw Error('input');
const buf=git(['cat-file','--batch'],files.map(x=>x.hash+'\n').join(''));
let at=0,logical=0,eol=0;
const sum=b=>crypto.createHash('sha256').update(b).digest('hex');
const manifest={};
for(const {hash,file} of files){
 const end=buf.indexOf(10,at), [actual,kind,n]=buf.toString('utf8',at,end).split(' ');
 const data=buf.subarray(end+1,end+1+Number(n));at=end+2+Number(n);
 if(hash!==actual||kind!=='blob'||data.length!==Number(n)||crypto.createHash('sha1').update('blob '+n+'\0').update(data).digest('hex')!==hash)throw Error(file);
 manifest[file]=sum(data);
 const target=path.resolve(root,file);
 if(!target.startsWith(root+path.sep))throw Error(target);
 fs.mkdirSync(path.dirname(target),{recursive:true});
 fs.writeFileSync(target,data,{flag:'wx'});logical+=data.length;
}
for(const {file,hash} of legacy){
 if(!files.some(x=>x.file===file&&x.hash===hash))throw Error(file);
 if(sum(fs.readFileSync(file))!==manifest[file]){
   if(sum(Buffer.from(fs.readFileSync(file,'utf8').replaceAll('\r\n','\n')))!==manifest[file])throw Error(file);
   eol++;
 }
}
const last=manifest['db/migrations/202612300168_customer_research.sql'];
if(mode==="snapshot")assert.equal(manifest['db/migrations/202612300169_product_improvement.sql'],"3bfa0897436082474e8f6c3f7bd775c6ac0632517b5255c250cc563cb6941a6e");
if(mode==="snapshot"&&last!=='9b4b06ddd5ecd4a2fbc4ade6f200c7c1249fa09883b3bc4c0376e2b8295220a6')throw Error('168');
fs.writeFileSync(root+".json",JSON.stringify(manifest,null,2));
console.log({tree,old:legacy.length,eol,last,lookup:manifest['db/migrations/202612310170_report_stage_lookup.sql'],new:manifest['db/migrations/202612300169_product_improvement.sql'],logical,files:files.length});
