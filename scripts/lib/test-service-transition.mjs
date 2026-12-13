import {randomUUID} from "node:crypto";

export async function reviewTransition(client,id,revision,conclusion){
  const {rows:[{brief}]}=await client.query("select public.student_service_brief($1) brief",[id]);
  const decisions=Object.fromEntries(brief.work.map(item=>[item.kind+":"+item.id,"KEEP"]));
  const command={kind:"TRANSITION",reason:"Fictional service review",nextSteps:"Retain existing work",
    token:brief.token,decisions,conclusion,reviewOn:null};
  return client.query("select public.save_student_service($1,$2,$3,$4)",[id,revision,command,randomUUID()]);
}
