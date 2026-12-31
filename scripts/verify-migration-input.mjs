import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";

const rows=execFileSync("git",["ls-tree","-r","HEAD","db/migrations/"],{encoding:"utf8"})
  .trimEnd().split("\n").filter(x=>x.endsWith(".sql")).map(x=>{
    const [entry,file]=x.split("\t");
    const [,type,blob]=entry.split(" ");
    assert.equal(type,"blob");
    return {file,blob};
  });
assert.deepEqual(rows.map(x=>x.file),readdirSync("db/migrations").filter(x=>x.endsWith(".sql")).sort().map(x=>"db/migrations/"+x));
const historical=rows.slice(0,188).map(r=>r.blob+"  "+r.file+"\n").join("");
assert.equal(createHash("sha256").update(historical).digest("hex"),
  "f9b1903db9c1208e8bed9333d492a6895e2b5ee978d22f62ea167f9ffcd4c8c4","Released migration objects changed");
for(const row of rows){
  const content=readFileSync(row.file);
  assert.equal(createHash("sha1").update("blob "+content.length+"\0").update(content).digest("hex"),row.blob,
    row.file+" checkout bytes differ from Git. Use an isolated raw checkout with core.autocrlf=false.");
  row.sha256=createHash("sha256").update(content).digest("hex");
}
console.log(JSON.stringify(rows,null,2));
console.log("PASS migration inputs",rows.length,rows.at(-1).file);
