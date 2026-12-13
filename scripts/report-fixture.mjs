import {randomUUID as id} from "node:crypto";
export async function guardian(db,ws,user,student,legal=true,emailConsent=true){
 const recipient=id(),relationship=id();
 await db.query("insert into public.contacts(id,workspace_id,owner_id,created_by,name_en,name_zh,email) values($1,$2,$3,$3,'Example Guardian','合成监护人',$4)",[recipient,ws,user,recipient+"@example.invalid"]);
 await db.query("insert into public.student_guardian_relationships(id,workspace_id,student_id,guardian_contact_id,relationship_type,legal_authority,created_by) values($1,$2,$3,$4,'GUARDIAN',$5,$6)",[relationship,ws,student,recipient,legal,user]);
 if(emailConsent)await db.query("insert into public.contact_consents(workspace_id,contact_id,channel,purpose,status,source,obtained_at,created_by,updated_by) values($1,$2,'EMAIL','SERVICE','GRANTED','FIXTURE',now(),$3,$3)",[ws,recipient,user]);
 const contactVersion=(await db.query("select to_jsonb(updated_at)#>>'{}' as stamp from public.contacts where id=$1",[recipient])).rows[0].stamp;
 return {recipient,contactVersion,relationship,relationshipRevision:1,basis:"SYNTH-REPORT",expires:new Date(Date.now()+86400000).toISOString()};
}
