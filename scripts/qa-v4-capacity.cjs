/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict");
const {writeFileSync}=require("node:fs");
const {join}=require("node:path");
const os=require("node:os");
module.exports=async function measure(j){
  // Independent load fixtures, added only after all journey assertions.
  const {query,one,command,student,staff:{review},output,ws,id}=j;
  const before=await review.get("/api/education?resource=students");
  const size=500;
  await query(`with subjects as (insert into contacts(workspace_id,owner_id,created_by,name_en,name_zh)
    select $1,$2,$2,'Example directory '||n,'模拟目录 '||n from generate_series(1,$3::int) n returning id)
    insert into students(workspace_id,owner_id,created_by,person_id,current_grade,academic_year)
    select $1,$2,$2,id,'G5','2025-2026' from subjects`,[ws,review.id,size]);
  for(let n=1;n<=24;n++){
    await command(review,"select save_student_assessment($1,$2,null,$3,$4)",[student,id(),{kind:"SUBJECT",name:"Reading",
      edition:"Scale A",dimension:"Overall",scale:"Ten",scores:[{format:"NUMBER",label:"Overall",value:"6",min:"0",max:"10",levels:[]}],
      state:"CONFIRMED",assessed_on:"2026-04-"+String(n).padStart(2,"0"),source:"EXAM",evidence:"TEST-"+n,notes:null,term:null,
      academic_year:null,placement_id:null,enrollment_id:null,repeat_id:null,repeat_revision:null,change_reference:null},id()]);
  }
  // The normal Task trigger creates each reminder. Advance only the test
  // clock for this batch. The real workers must decide eligibility and deliver.
  const workload=await query(`insert into crm_tasks(workspace_id,title_zh,title_en,related_type,related_id,related_label,status,priority,owner_id,due_at,created_by)
    select $1,'模拟提醒','Reminder sample','STUDENT',s.id,'','TODO','NORMAL',$2,now()+interval '2 hours',$2
    from students s join contacts c on s.person_id=c.id where s.workspace_id=$1 and c.name_en like 'Example directory %' order by s.id limit 60 returning id`,[ws,review.id]);
  const backlog=await query(`update reminders set scheduled_at=now()-interval '1 minute'
    where source_id=any($1) and source_type='TASK' and status='PENDING' and reminder_type='TASK_DUE' returning id`,[workload.map(x=>x.id)]);
  const measured={environment:{cpu:os.cpus()[0].model,cores:os.cpus().length,memoryGiB:Math.round(os.totalmem()/2**30),
    node:process.version,pg:(await one("show server_version")).server_version},added:size,concurrency:2,requests:{},plans:{}};
  const persist=()=>writeFileSync(join(output,"capacity.json"),JSON.stringify(measured,null,2));
  const endpoints={directory:"education?resource=students&page=2",overview:"education?resource=studentDetail&id="+student,
    assessments:"academic-development?resource=assessments&page=2&studentId="+student,
    actions:"action-center?resource=students",relations:"student-progress?resource=options&optionKind=APPLICATION&query=FINAL-SCHOOL&studentId="+student,
    management:"management/overview",reports:"student-reports?studentId="+student};
  for(const [name,path] of Object.entries(endpoints)){
    const sample=async()=>{
      const start=performance.now();
      const data=await review.get("/api/"+path);
      const ms=Math.round(performance.now()-start);
      if(name==="directory")assert.equal(data.total,before.total+size);
      if(name==="assessments")assert.equal(data.total,27);
      if(name==="relations")assert.equal(data.total,1);
      if(name==="overview")assert.equal(data.item.id,student);
      return {ms,total:data.total,rows:data.items?.length};
    };
    measured.requests[name]=[await sample(),...await Promise.all([sample(),sample()])];
    persist();
  }
  const queries={
    directory:"select * from list_student_family_page('',2,20,'all',null,null)",
    overview:"select * from student_academic_records where student_id=$1 order by valid_from desc limit 20",
    assessments:"select * from student_assessments where student_id=$1 order by assessed_on desc limit 20",
    actions:"select student_lifecycle_actions('{}')",
    relations:"select id from student_application_records where student_id=$1 and external_application_id ilike '%FINAL-SCHOOL%'",
    management:"select management_overview('{}')",
    reports:"select id,status from student_reports where student_id=$1 order by created_at desc limit 20",
  };
  for(const [key,sql] of Object.entries(queries)){
    const row=await command(review,"explain (analyze,buffers,format json) "+sql,sql.includes("$1")?[student]:[]);
    measured.plans[key]=row["QUERY PLAN"][0];
    persist();
  }
  assert.equal(backlog.length,60);
  const ids=backlog.map(x=>x.id);
  const pending=()=>one("select count(*)::int n from reminders where id=any($1) and status='PENDING'",[ids]);
  assert.equal((await pending()).n,60);
  measured.worker={batch:60,concurrentMs:await Promise.all([j.worker(),j.worker()]),remaining:(await pending()).n};
  assert.equal(measured.worker.remaining,0);
  const deliveries=()=>one("select count(*)::int n from user_notifications where source_type='TASK' and source_id in (select source_id from reminders where id=any($1))",[ids]);
  assert.equal((await deliveries()).n,60);
  measured.worker.repeatMs=await j.worker();
  measured.worker.states=await query("select status,count(*)::int n from reminders where id=any($1) group by status",[ids]);
  measured.worker.delivered=(await deliveries()).n;
  assert.equal(measured.worker.delivered,60);
  assert.deepEqual(measured.worker.states,[{status:"DELIVERED",n:60}]);
  assert.deepEqual(await j.published(),j.history);
  persist();
  j.log("Bounded capacity sample",{requests:measured.requests,worker:measured.worker});
};
