import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {spawnSync} from "node:child_process";
import {copyFileSync,mkdirSync,mkdtempSync,readdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import pg from "pg";
import {rpcArgumentValues} from "../lib/db/rpc-arguments.ts";

// Fresh loopback-only, temporary storage. Never reads dotenv or an application database URL.
const container=`lumina-crm-calendar-it-${randomBytes(5).toString("hex")}`,password=randomBytes(32).toString("hex");
const image=process.env.CALENDAR_TEST_POSTGRES_IMAGE||"postgres:18.7-trixie",deadline=Date.now()+50_000;
assert.match(image,/^postgres:18\.\d+-(trixie|bookworm)$/);
const output="work/calendar-actions-postgres";mkdirSync(output,{recursive:true});
writeFileSync(`${output}/container.json`,JSON.stringify({container,image}));
const env={...process.env,NODE_ENV:"test",DATABASE_SSL:"false"};
for(const key of Object.keys(env))if(/DATABASE_URL$|DATABASE_ADMIN_URL|CRM_.*DB_PASSWORD|CRM_WORKSPACE_ID|ENCRYPTION_KEY|HASH_SECRET|WEBHOOK|API_KEY|APP_URL/.test(key))delete env[key];
for(const role of ["APP","SYSTEM","WORKER","MIGRATOR","BACKUP"])env[`CRM_${role}_DB_PASSWORD`]=randomBytes(32).toString("hex");
function run(command,args,label,environment=env){const result=spawnSync(command,args,{env:environment,encoding:"utf8",timeout:Math.max(1,Math.min(30_000,deadline-Date.now())),windowsHide:true});writeFileSync(`${output}/${label}.log`,`${result.stdout??""}\n${result.stderr??""}`);if(result.error||result.status!==0)throw new Error(`CALENDAR_TEST_SUBPROCESS_FAILED:${label}`);return result.stdout.trim();}
let client,started=false;const peers=[];
try{
 run("docker",["run","--detach","--rm","--pull=never","--name",container,"--label","com.lumina.crm.test=calendar-actions","--publish","127.0.0.1::5432","--tmpfs","/var/lib/postgresql:rw,noexec,nosuid,size=768m","--env","POSTGRES_DB=calendar_test","--env","POSTGRES_USER=postgres","--env","POSTGRES_PASSWORD",image],"container",{...env,POSTGRES_PASSWORD:password});started=true;
 const port=run("docker",["inspect","--format","{{(index (index .NetworkSettings.Ports \"5432/tcp\") 0).HostPort}}",container],"port");assert.match(port,/^\d+$/);
 const url=`postgresql://postgres:${password}@127.0.0.1:${port}/calendar_test`;
 for(let n=0;n<25;n++){client=new pg.Client({connectionString:url,connectionTimeoutMillis:500,statement_timeout:5000});try{await client.connect();break;}catch{await client.end().catch(()=>{});client=undefined;if(n===24)throw new Error("CALENDAR_TEST_DATABASE_NOT_READY");await new Promise(resolve=>setTimeout(resolve,200));}}
 env.DATABASE_ADMIN_URL=url;env.MIGRATION_DATABASE_URL=url;
 run(process.execPath,["scripts/db-bootstrap.mjs"],"bootstrap");
 const legacyRoot=mkdtempSync(join(output,"legacy-"));
 mkdirSync(join(legacyRoot,"scripts"));mkdirSync(join(legacyRoot,"db","migrations"),{recursive:true});
 copyFileSync("scripts/db-migrate.mjs",join(legacyRoot,"scripts","db-migrate.mjs"));
 for(const file of readdirSync("db/migrations").filter(name=>name.endsWith(".sql")&&name<"202612040149")){
  copyFileSync(join("db","migrations",file),join(legacyRoot,"db","migrations",file));
 }
 run(process.execPath,[join(legacyRoot,"scripts","db-migrate.mjs")],"legacy-migrate");
 const ws="00000000-0000-4000-8000-000000000001",actor=randomUUID(),other=randomUUID(),foreign=randomUUID(),otherWs=randomUUID(),member=randomUUID();
 await client.query("insert into app_auth.accounts(id,email,username,last_sign_in_at) values($1,'calendar.actor@example.test','fictional-calendar-actor',now()),($2,'calendar.peer@example.test','fictional-calendar-peer',now()),($3,'calendar.foreign@example.test','fictional-calendar-foreign',now()),($4,'calendar.member@example.test','fictional-calendar-member',now())",[actor,other,foreign,member]);
 await client.query("insert into public.workspaces(id,slug,name) values($1,'calendar-other','Fictional Calendar Workspace')",[otherWs]);
 await client.query("insert into public.workspace_memberships(workspace_id,user_id,role) values($1,$2,'SALES_SPECIALIST'),($1,$3,'SALES_SPECIALIST'),($4,$5,'ADMIN'),($1,$6,'SALES_SPECIALIST')",[ws,actor,other,otherWs,foreign,member]);
 await client.query("update app_auth.accounts set must_change_password=false where id=any($1::uuid[])",[[actor,other,member,foreign]]);
 await client.query("update public.workspace_memberships set must_change_password=false where user_id=any($1::uuid[])",[[actor,other,member,foreign]]);
 const org=randomUUID(),org2=randomUUID(),foreignOrg=randomUUID(),contact=randomUUID(),contact2=randomUUID(),privateContact=randomUUID(),archivedContact=randomUUID();
 await client.query("insert into public.organizations(id,workspace_id,name_zh,name_en,owner_id,created_by) values($1,$4,'机构一','Fictional School A',$6,$6),($2,$4,'机构二','Fictional School B',$6,$6),($3,$5,'外部','Foreign School',$7,$7)",[org,org2,foreignOrg,ws,otherWs,actor,foreign]);
 await client.query("insert into public.contacts(id,workspace_id,organization_id,name_zh,name_en,owner_id,created_by) values($1,$5,$6,'联系人一','Fictional Contact A',$7,$7),($2,$5,$6,'联系人二','Fictional Contact B',$7,$7),($3,$5,null,'私有','Private Fictional Contact',$8,$8),($4,$5,null,'归档','Archived Fictional Contact',$7,$7)",[contact,contact2,privateContact,archivedContact,ws,org,actor,other]);
 const context=async(connection=client,user=actor,workspace=ws)=>{await connection.query("reset role");await connection.query("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[user,workspace]);await connection.query("set role crm_app");};
 await context();
 const creationEntries=(attendees=[],key=randomUUID())=>Object.entries({title_zh:"示例日程",title_en:"Fictional schedule",event_type:"MEETING",relation_type:null,relation_id:null,relation_label:"",starts:"2030-01-01T02:00:00Z",ends:"2030-01-01T03:00:00Z",event_channel:"Teams",reminders:[1440],attendees,target_request_key:key});
 const creationSql=entries=>`select * from public.create_appointment_with_delivery(${entries.map(([name],index)=>`"${name}" => $${index+1}`).join(",")})`;
 const createViaGateway=async(entries,connection=client)=>(await connection.query(creationSql(entries),await rpcArgumentValues(connection,"create_appointment_with_delivery",entries))).rows[0];
 const legacyEntries=Object.entries({...Object.fromEntries(creationEntries()),relation_type:"USER",relation_id:other,relation_label:"Fictional legacy member"});
 const history=await createViaGateway(legacyEntries),legacyKey=randomUUID();
 const legacyChange=async()=> (await client.query("select public.mutate_calendar_appointment($1,'UPDATE',1,$2,'2030-01-02T02:00Z','2030-01-02T03:00Z') item",[history.id,legacyKey])).rows[0].item;
 const legacyReceipt=await legacyChange();
 const completedLegacy=await createViaGateway(Object.entries({...Object.fromEntries(creationEntries()),relation_label:"Fictional free-text context"}));
 await client.query("select public.mutate_calendar_appointment($1,'COMPLETE',1,$2)",[completedLegacy.id,randomUUID()]);
 const invalidLegacy=await createViaGateway(Object.entries({...Object.fromEntries(creationEntries()),relation_type:"CONTACT",relation_id:archivedContact,relation_label:"Archived Fictional Contact"}));
 await client.query("reset role");
 await client.query("update public.contacts set archived_at=now() where id=$1",[archivedContact]);
 const noticesAndReminders=async()=>(await client.query("select (select count(*)::int from public.user_notifications where source_id=$1) notices,(select count(*)::int from public.reminders where source_id=$1) reminders",[history.id])).rows[0];
 const legacyEffects=await noticesAndReminders();
 run(process.execPath,["scripts/db-migrate.mjs"],"migrate");
 assert.deepEqual(await noticesAndReminders(),legacyEffects);
 await context();
 assert.deepEqual(await legacyChange(),legacyReceipt);
 assert.equal((await createViaGateway(legacyEntries)).id,history.id);
 const readLinks=async id=>(await client.query("select * from public.calendar_read_associations(array[$1]::uuid[])",[id])).rows[0];
 assert.deepEqual((await readLinks(history.id)).relations.map(({id,type})=>({id,type})),[{type:"USER",id:other}]);
 assert.deepEqual((await readLinks(invalidLegacy.id)).relations,[]);
 assert.equal((await readLinks(invalidLegacy.id)).unavailable,1);
 assert.equal((await readLinks(completedLegacy.id)).legacy_label,"Fictional free-text context");
 assert.equal((await client.query("select status from public.appointments where id=$1",[completedLegacy.id])).rows[0].status,"COMPLETED");
 console.log("PASS forward migration, typed and unavailable history, completed and free-text history, exact legacy retries and unchanged reminders and invitations.");
 assert.equal((await client.query("select jsonb_typeof($1::jsonb) kind",[[]])).rows[0].kind,"object","unencoded JS arrays reproduce PostgreSQL-array transport instead of JSON arrays");
 const emptyEntries=creationEntries();
 await assert.rejects(client.query(creationSql(emptyEntries),emptyEntries.map(([,value])=>value)),/appointment_invalid|cannot get array length|invalid input syntax for type json/);
 const created=await createViaGateway(emptyEntries);assert.ok(created.id);assert.equal(created.event_version,1);assert.deepEqual(await createViaGateway(emptyEntries),created);
 const attendedEntries=creationEntries([{email:"attendee@example.test",consentConfirmed:true}]);
 const attended=await createViaGateway(attendedEntries);assert.ok(attended.id);assert.deepEqual(await createViaGateway(attendedEntries),attended);
 await assert.rejects(createViaGateway(creationEntries([{email:"attendee@example.test",consentConfirmed:false}])),/appointment_attendee_consent_required/);
 await client.query("reset role");
 const creationFacts=(await client.query("select (select count(*)::int from public.appointment_attendees where appointment_id=$1) attendees,(select count(*)::int from public.calendar_deliveries where appointment_id=$1) deliveries",[attended.id])).rows[0];
 assert.deepEqual(creationFacts,{attendees:1,deliveries:1});await context();
 console.log("PASS reproduced original JSONB array failure; real empty-attendee and invited appointment creation, exact replay, SQL-array reminders and consent denial now verified.");
 const seed=async()=>{await client.query("reset role");const id=randomUUID();await client.query("insert into public.appointments(id,workspace_id,title_zh,title_en,appointment_type,starts_at,ends_at,owner_id,created_by) values($1,$2,'示例预约','Fictional appointment','MEETING','2030-01-01T02:00Z','2030-01-01T03:00Z',$3,$3)",[id,ws,actor]);await client.query("insert into public.appointment_attendees(workspace_id,appointment_id,email,name,consent_confirmed,created_by) values($1,$2,'attendee@example.test','Fictional Attendee',true,$3)",[ws,id,actor]);await context();return id;};
 const mutate=async(id,action,version,key=randomUUID(),connection=client)=>{const start=action==="UPDATE"?"2030-01-02T02:00Z":null,end=action==="UPDATE"?"2030-01-02T03:00Z":null;return (await connection.query("select public.mutate_calendar_appointment($1,$2,$3,$4,$5,$6) item",[id,action,version,key,start,end])).rows[0].item;};
 const facts=async id=>{await client.query("reset role");const row=(await client.query("select event_version,status,completed_at,(select count(*)::int from public.calendar_deliveries where appointment_id=a.id) deliveries,(select count(*)::int from public.audit_events where entity_id=a.id::text and action in ('APPOINTMENT_UPDATE','APPOINTMENT_CANCEL','APPOINTMENT_COMPLETE')) audits from public.appointments a where id=$1",[id])).rows[0];await context();return row;};
 const id=await seed(),key=randomUUID(),first=await mutate(id,"UPDATE",1,key);assert.equal(first.event_version,2);assert.deepEqual(await mutate(id,"UPDATE",1,key),first);assert.equal((await facts(id)).deliveries,1);assert.equal((await facts(id)).audits,1);
 await assert.rejects(mutate(id,"CANCEL",1,key),/appointment_request_conflict/);await assert.rejects(mutate(id,"CANCEL",1),/appointment_state_changed/);
 const completeKey=randomUUID(),completed=await mutate(id,"COMPLETE",2,completeKey),before=await facts(id);assert.equal(completed.status,"COMPLETED");assert.equal(before.event_version,3);assert.deepEqual(await mutate(id,"COMPLETE",2,completeKey),completed);assert.deepEqual(await facts(id),before);
 assert.deepEqual(await mutate(id,"UPDATE",1,key),first);assert.deepEqual(await facts(id),before);await assert.rejects(mutate(id,"CANCEL",3),/appointment_state_changed/);
 const cancelledId=await seed(),cancelKey=randomUUID(),cancelled=await mutate(cancelledId,"CANCEL",1,cancelKey);assert.equal(cancelled.status,"CANCELLED");assert.deepEqual(await mutate(cancelledId,"CANCEL",1,cancelKey),cancelled);assert.equal((await facts(cancelledId)).deliveries,1);await assert.rejects(mutate(cancelledId,"COMPLETE",2),/appointment_state_changed/);
 const protectedId=await seed();await context(client,other);await assert.rejects(mutate(protectedId,"COMPLETE",1),/appointment_forbidden/);await context(client,foreign,otherWs);await assert.rejects(mutate(protectedId,"UPDATE",1),/appointment_forbidden/);await context();
 await assert.rejects(client.query("select public.complete_appointment($1)",[protectedId]),/permission denied/);await assert.rejects(client.query("select public.update_appointment_delivery($1,'CANCEL')",[protectedId]),/permission denied/);await assert.rejects(client.query("update public.appointments set status='COMPLETED' where id=$1",[protectedId]),/permission denied/);
 console.log("PASS exact replay, payload conflict, current versions, terminal lifecycle, tenant/owner scope and legacy/direct-write denial.");
 // Two independent connections racing from the same version yield one accepted transition.
 const race=await seed();for(let n=0;n<2;n++){const peer=new pg.Client({connectionString:url,statement_timeout:5000});await peer.connect();peers.push(peer);await context(peer);}
 const raceResults=await Promise.allSettled(peers.map(peer=>mutate(race,"UPDATE",1,randomUUID(),peer)));assert.equal(raceResults.filter(result=>result.status==="fulfilled").length,1);assert.match(raceResults.find(result=>result.status==="rejected").reason.message,/appointment_state_changed/);assert.equal((await facts(race)).deliveries,1);
 // A delivery failure must roll back the appointment, audit and receipt together.
 const atomic=await seed(),atomicKey=randomUUID();await client.query("reset role");await client.query("create function public.calendar_test_reject_delivery() returns trigger language plpgsql as $$begin raise exception 'fictional_delivery_failure';end$$;create trigger calendar_test_reject before insert on public.calendar_deliveries for each row execute function public.calendar_test_reject_delivery()");await context();
 await assert.rejects(mutate(atomic,"UPDATE",1,atomicKey),/fictional_delivery_failure/);const rolled=await facts(atomic);assert.equal(rolled.event_version,1);assert.equal(rolled.deliveries,0);assert.equal(rolled.audits,0);await client.query("reset role");assert.equal((await client.query("select count(*)::int n from public.mutation_receipts where request_key=$1",[atomicKey])).rows[0].n,0);await client.query("drop trigger calendar_test_reject on public.calendar_deliveries;drop function public.calendar_test_reject_delivery()");
 await context();
 const link=(type,id)=>({type,id});
 const members=[link("USER",actor),link("USER",other),link("USER",member)];
 const mixedLinks=[link("CONTACT",contact),link("CONTACT",contact2),link("ORGANIZATION",org),link("ORGANIZATION",org2),...members];
 const createMulti=async(relations,requestKey=randomUUID())=>{
  const name="create_calendar_appointment",entries=[...creationEntries([],requestKey),["p_relations",relations]];
  const sql=`select * from public.${name}(${entries.map(([key],index)=>`"${key}" => $${index+1}`).join(",")})`;
  return (await client.query(sql,await rpcArgumentValues(client,name,entries))).rows[0];
 };
 const empty=await createMulti([]);assert.deepEqual((await readLinks(empty.id)).relations,[]);
 const single=await createMulti([link("CONTACT",contact)]);assert.equal((await readLinks(single.id)).relations.length,1);
 const mixedKey=randomUUID(),mixed=await createMulti(mixedLinks,mixedKey);
 assert.deepEqual(await createMulti([...mixedLinks].reverse(),mixedKey),mixed);
 await assert.rejects(createMulti(mixedLinks.slice(1),mixedKey),/appointment_idempotency_conflict/);
 for(const bad of [[link("CONTACT",contact),link("CONTACT",contact)],[link("ORGANIZATION",foreignOrg)],[link("CONTACT",archivedContact)],[link("CONTACT",privateContact)],[link("USER",foreign)]]){
  const badKey=randomUUID();
  await assert.rejects(createMulti([...bad,link("USER",other)],badKey),/appointment_relation_invalid|appointment_member_unavailable/);
  assert.equal(await createMulti([],badKey).then(result=>result.event_version),1,"a failed command leaves the creation key reusable");
 }
 const scoped=await readLinks(mixed.id);
 assert.equal(scoped.relations.length,7);assert.equal(scoped.can_edit,true);
 const gatewayProjection=(await client.query("select * from public.calendar_appointment_records where id=$1",[mixed.id])).rows[0];
 assert.equal(gatewayProjection.id,mixed.id);assert.equal("related_label" in gatewayProjection,false);
 assert.ok(scoped.relations.some(item=>item.labelEn==="Fictional Contact A"));
 const timeline=(await client.query("select public.customer_timeline($1,1,20,array['APPOINTMENT']) result",[org])).rows[0].result;
 assert.equal(timeline.items.filter(item=>item.entityId===mixed.id).length,1);
 await assert.rejects(client.query("select related_label from public.appointments where id=$1",[mixed.id]),/permission denied/);
 await assert.rejects(client.query("select * from public.appointment_relations"),/permission denied/);
 for(const guest of [other,member]){
  await context(client,guest);
  const guestView=await readLinks(mixed.id);
  assert.equal(guestView.incoming,true);assert.equal(guestView.can_edit,false);
  assert.deepEqual(guestView.relations.map(item=>item.type),["USER","USER","USER"]);
  assert.equal(guestView.unavailable,0);
  await assert.rejects(mutate(mixed.id,"UPDATE",1),/appointment_forbidden/);
 }
 await context(client,foreign,otherWs);assert.equal(await readLinks(mixed.id),undefined);await context();
 await client.query("reset role");
 const participants=async()=>(await client.query("select recipient_id,status from public.reminders where source_id=$1 order by recipient_id,scheduled_at",[mixed.id])).rows;
 const memberNotices=async()=>(await client.query("select user_id,title_key,values->>'eventVersion' version from public.user_notifications where source_id=$1 and kind='CALENDAR_INVITE' order by created_at,user_id",[mixed.id])).rows;
 assert.deepEqual(new Set((await participants()).map(row=>row.recipient_id)),new Set([actor,other,member]));
 assert.equal((await participants()).length,3);
 assert.deepEqual(new Set((await memberNotices()).map(row=>row.user_id)),new Set([other,member]));
 assert.equal((await memberNotices()).length,2);
 assert.equal((await client.query("select count(*)::int n from public.calendar_deliveries where appointment_id=$1",[mixed.id])).rows[0].n,0);
 await context();
 const changeLinks=async(event,version,patch,key,connection=client)=>(await connection.query(
  "select public.mutate_calendar_appointment($1,'UPDATE',$2,$3,'2030-01-03T02:00Z','2030-01-03T03:00Z',$4::jsonb) item",
  [event,version,key,JSON.stringify(patch)])).rows[0].item;
 const relationRace=await createMulti([]);
 const concurrentLinks=await Promise.allSettled([
  changeLinks(relationRace.id,1,[link("ORGANIZATION",org)],randomUUID(),peers[0]),
  changeLinks(relationRace.id,1,[link("ORGANIZATION",org2)],randomUUID(),peers[1]),
 ]);
 assert.equal(concurrentLinks.filter(outcome=>outcome.status==="fulfilled").length,1);
 assert.match(concurrentLinks.find(outcome=>outcome.status==="rejected").reason.message,/appointment_state_changed/);
 assert.equal((await readLinks(relationRace.id)).relations.length,1);
 const remaining=mixedLinks.filter(item=>item.id!==other),changeKey=randomUUID();
 const moved=await changeLinks(mixed.id,1,remaining,changeKey);
 assert.deepEqual(await changeLinks(mixed.id,1,[...remaining].reverse(),changeKey),moved);
 await assert.rejects(changeLinks(mixed.id,1,[],changeKey),/appointment_request_conflict/);
 await assert.rejects(changeLinks(mixed.id,1,remaining,randomUUID()),/appointment_state_changed/);
 await context(client,other);assert.equal(await readLinks(mixed.id),undefined);
 await client.query("reset role");
 const changedNotices=(await memberNotices()).filter(row=>row.version==="2");
 assert.deepEqual(new Set(changedNotices.map(row=>row.user_id+":"+row.title_key)),new Set([other+":calendarInvite.cancelled",member+":calendarInvite.updated"]));
 assert.ok((await participants()).filter(row=>row.recipient_id===other).every(row=>row.status==="CANCELLED"));
 assert.deepEqual(new Set((await participants()).filter(row=>row.status==="PENDING").map(row=>row.recipient_id)),new Set([actor,member]));
 await context();
 await mutate(mixed.id,"COMPLETE",2);
 assert.equal((await readLinks(mixed.id)).relations.length,6);
 await client.query("reset role");
 assert.equal((await memberNotices()).filter(row=>row.title_key==="calendarInvite.completed").length,1);
 assert.ok((await participants()).every(row=>row.status==="CANCELLED"));
 const subjectScope=(await client.query("select public.privacy_scope_snapshot($1,$2) scope",[contact,ws])).rows[0].scope;
 assert.equal(subjectScope.appointments,2);
 const privacyRequest=(await client.query("insert into public.privacy_requests(workspace_id,requester_contact_id,request_type,identity_status,request_note,created_by) values($1,$2,'EXPORT','VERIFIED','Fictional calendar export',$3) returning id",[ws,contact,actor])).rows[0].id;
 const token=randomUUID();
 const job=(await client.query("insert into public.generated_jobs(workspace_id,job_type,privacy_request_id,parameters,created_by,status,lease_token,lease_expires_at) values($1,'PRIVACY_EXPORT',$2,$3,$4,'PROCESSING',$5,now()+interval '5 minutes') returning id",[ws,privacyRequest,{contactId:contact},actor,token])).rows[0].id;
 await client.query("set role crm_worker");
 const exportRows=(await client.query("select public.calendar_privacy_records($1,$2) items",[job,token])).rows[0].items;
 assert.deepEqual(new Set(exportRows.map(item=>item.id)),new Set([single.id,mixed.id]));
 assert.ok(exportRows.every(item=>Object.keys(item).sort().join(",")==="appointment_type,ends_at,id,starts_at,status"));
 await assert.rejects(client.query("select public.calendar_privacy_records($1,$2)",[job,randomUUID()]),/worker_lease_lost/);
 await client.query("reset role");
 const deletion=(await client.query("insert into public.privacy_requests(workspace_id,requester_contact_id,request_type,identity_status,request_note,created_by) values($1,$2,'DELETION','VERIFIED','Fictional calendar deletion',$3) returning id",[ws,contact,actor])).rows[0].id;
 await client.query("select public.start_privacy_execution($1,$2)",[deletion,other]);
 assert.equal((await client.query("select count(*)::int n from public.appointment_relations where relation_id=$1",[contact])).rows[0].n,0);
 await context();assert.ok((await readLinks(mixed.id)).relations.every(item=>item.id!==contact));
 console.log("PASS multiple same-type and mixed links, atomic failures, replay, version checks, invite privacy, deduplicated timeline, member changes, completion and subject-scoped privacy export/detachment.");
 const recycled=await createMulti([link("USER",member)],randomUUID());
 await assert.rejects(client.query("select public.archive_business_record('APPOINTMENT',a.id,null,a.updated_at,$2) from public.appointments a where a.id=$1",[recycled.id,randomUUID()]),/business_delete_referenced/);
 await mutate(recycled.id,"CANCEL",1);
 await client.query("select public.archive_business_record('APPOINTMENT',a.id,null,a.updated_at,$2) from public.appointments a where a.id=$1",[recycled.id,randomUUID()]);
 assert.equal(await readLinks(recycled.id),undefined);
 await client.query("reset role");
 const lost=await client.query("select archived_at::text as archived_at,(select count(*)::int from public.reminders r where r.source_id=a.id and r.status='PENDING') pending from public.appointments a where a.id=$1",[recycled.id]);
 assert.ok(lost.rows[0].archived_at);assert.equal(lost.rows[0].pending,0);
 await context();
 await client.query("select public.restore_recycle_record_command('personal','APPOINTMENT',$1,$2,$3)",[recycled.id,lost.rows[0].archived_at,randomUUID()]);
 assert.equal((await readLinks(recycled.id)).relations.length,1);
 assert.equal((await client.query("select status from public.appointments where id=$1",[recycled.id])).rows[0].status,"CANCELLED");
 const upcoming=await createMulti([link("USER",member)]);
 await client.query("reset role");
 await client.query("update public.workspace_memberships set status='SUSPENDED' where workspace_id=$1 and user_id=$2",[ws,member]);
 await client.query("update public.reminders set scheduled_at=now()-interval '1 minute' where source_id=$1 and recipient_id=$2 and status='PENDING'",[upcoming.id,member]);
 await client.query("set role crm_worker");
 assert.equal((await client.query("select public.process_due_reminders(50) count")).rows[0].count,0);
 await client.query("reset role");
 assert.equal((await client.query("select status from public.reminders where source_id=$1 and recipient_id=$2",[upcoming.id,member])).rows[0].status,"CANCELLED");
 await context();await assert.rejects(createMulti([link("USER",member)]),/appointment_member_unavailable/);
 await client.query("reset role");
 console.log("PASS protected scheduled state, cancelled archive/restore, suspended reminders and no new invitation to a suspended member.");
 await client.query("update public.workspace_memberships set status='SUSPENDED' where workspace_id=$1 and user_id=$2",[ws,actor]);await context();await assert.rejects(mutate(id,"UPDATE",1,key),/appointment_forbidden/);
 console.log("PASS concurrent stale action, atomic delivery failure rollback and suspended-actor replay denial. No real calendar invitation sent.");
 writeFileSync(`${output}/result.json`,JSON.stringify({passed:true,image,checks:["migration","receipts","versions","terminal states","scope","legacy denial","concurrency","atomic rollback","suspension","multiple links","member notices and reminders","timeline","privacy export","recycle restore"]}));
}finally{
 for(const peer of peers)await peer.end().catch(()=>{});await client?.end().catch(()=>{});
 if(started){assert.match(container,/^lumina-crm-calendar-it-[a-f0-9]{10}$/);const cleanup=spawnSync("docker",["rm","--force",container],{encoding:"utf8",timeout:10000,windowsHide:true});writeFileSync(`${output}/cleanup.log`,`${cleanup.stdout??""}\n${cleanup.stderr??""}`);if(cleanup.status!==0&&!cleanup.stderr?.includes("No such container"))throw new Error("CALENDAR_TEST_CLEANUP_FAILED");}
}
