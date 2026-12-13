/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const {randomUUID:id}=require("node:crypto");
const {writeFileSync}=require("node:fs");
const path=require("node:path");
const {Client}=require("pg");

// Keep the commercial ledger intact for the duration of this run. The caller
// provisions and later disposes of this dedicated synthetic database.
module.exports=async function accept({browser,base,output,report,createIdentity}){
  const {safeTestDatabase}=await import("./student-ai-fixture.mjs");
  assert.match(base,/^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
  const url=safeTestDatabase();
  assert.equal(new URL(url).pathname,"/lumina_student_progress_qa_fresh");
  const client=new Client({connectionString:url});
  await client.connect();
  const ws=process.env.CRM_WORKSPACE_ID;
  const query=async(sql,args=[])=>(await client.query(sql,args)).rows;
  const one=async(sql,args=[])=>{
    const rows=await query(sql,args);
    assert.equal(rows.length,1,sql.slice(0,100));
    return rows[0];
  };
  const mark=(await one("select shobj_description(oid,'pg_database') label from pg_database where datname=current_database()")).label;
  assert.equal(mark,"synthetic-v4-acceptance");
  const contexts=[],staff={},events=[],ref=id().slice(0,8);
  const log=(name,data={})=>{
    events.push({name,...data});
    writeFileSync(path.join(output,"journey.json"),JSON.stringify(events,null,2));
    console.log("[V4]",name);
  };
  const capture=async(page,label)=>{
    const dimensions=await page.evaluate(()=>({width:innerWidth,content:document.documentElement.scrollWidth,
      drawers:Array.from(document.querySelectorAll('[role=dialog]')).filter(el=>el.offsetWidth).map(el=>[el.clientWidth,el.scrollWidth])}));
    assert.ok(dimensions.content<=dimensions.width+1,label+" overflow");
    for(const [width,content] of dimensions.drawers)assert.ok(content<=width+1);
    const screenshot=label+".png";
    await page.screenshot({path:path.join(output,screenshot),animations:"disabled"});
    report.pages.push({label,screenshot,route:new URL(page.url()).pathname,dimensions});
  };
  const staffSession=async(name,role)=>{
    const user=await createIdentity(role,"v4"+name);
    const actor=staff[name]={id:user.id,role};
    const ctx=await browser.newContext({locale:"en",viewport:{width:1440,height:900}});
    contexts.push(ctx);
    await ctx.addCookies([
      {name:"crm_session",value:user.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},
      {name:"crm_csrf",value:user.token.csrf_token,url:base,sameSite:"Lax"},
      {name:"lumina-locale",value:"en",url:base,sameSite:"Lax"}
    ]);
    const headers={origin:base,"x-csrf-token":user.token.csrf_token};
    await query("insert into user_preferences(user_id,workspace_id,locale) values($1,$2,'en') on conflict(user_id) do update set locale='en'",[user.id,ws]);
    await query("update user_profiles set display_name_en=$1,display_name_zh=$1 where user_id=$2",["Example "+name,user.id]);
    const page=await ctx.newPage();
    page.setDefaultTimeout(6000);
    const json=async(method,route,data,expected)=>{
      const start=performance.now();
      const response=await ctx.request.fetch(base+route,{method,headers,data,timeout:15000}).catch(error=>{
        // Playwright transport errors include request headers. Never log cookies.
        throw new Error([name,method,route.split("?")[0],error.name,"transport failure"].join(" "));
      });
      const body=await response.json();
      const api=route.split("?")[0];
      const status=response.status();
      events.push({actor:name,method,api,status,operation:data?.operation??data?.op,ms:Math.round(performance.now()-start)});
      assert.ok(expected?[expected].flat().includes(status):response.ok(),
        [name,method,api,data?.operation??data?.op,status,body.code??body.error?.code,body.field??body.error?.field].join(" "));
      return body;
    };
    return Object.assign(actor,{page,context:ctx,json,
      get:(route,expected)=>json("GET",route,undefined,expected),
      post:(route,data,expected)=>json("POST",route,data,expected)});
  };
  const command=async(actor,sql,args)=>{
    await client.query("begin");
    try{
      await query("select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true),set_config('app.aal','aal2',true)",[ws,actor.id]);
      await client.query("set local role crm_app");
      const result=await query(sql,args);
      await client.query("commit");
      return result[0];
    }catch(e){await client.query("rollback");throw e;}
  };
  try{
    for(const [name,role] of Object.entries({review:"SUPER_ADMIN",sales:"SALES_DIRECTOR",manager:"SALES_MANAGER",
      intake:"OPERATIONS_SPECIALIST",advisor:"ACADEMIC_SPECIALIST",finance:"FINANCE_MANAGER"}))await staffSession(name,role);
    const {review,sales,intake}=staff;
    const h=id(),p=id(),c=id(),p2=id(),c2=id(),campus=id(),college=id(),other=id();
    await query("insert into households(id,workspace_id,name_en,name_zh,owner_id,created_by) values($1,$2,'Example family','虚构家庭',$3,$3)",[h,ws,sales.id]);
    for(const [product,cohort,name] of [[p,c,"Bridge"],[p2,c2,"Degree"]]){
      await query("insert into products(id,workspace_id,code,name_en,name_zh,billing_unit,duration_en,duration_zh) values($1,$2,$3,$4,$4,'PROJECT','Two years','两年')",[product,ws,name+ref,name]);
      await query("insert into product_cohorts(id,workspace_id,product_id,code,name_en,name_zh,status) values($1,$2,$3,$4,$5,$5,'ACTIVE')",[cohort,ws,product,name+ref,"Example term"]);
    }
    for(const school of [campus,college,other])await query("insert into organizations(id,workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$3,$3,$4,$4)",[school,ws,intake.id,(school===campus?"Example start":school===other?"Twin north":"Twin south")+" "+ref]);
    const contacts=[];
    for(const label of ["Example learner","Example sibling","Example guardian","Example relative"]){
      const person=id();contacts.push(person);
      await query("insert into contacts(id,workspace_id,name_en,name_zh,owner_id,created_by) values($1,$2,$3,$3,$4,$4)",[person,ws,label,intake.id]);
    }
    const [person,sibling,parent,relative]=contacts;
    const grant=(contact,actor,level)=>review.post("/api/contacts/"+contact+"/access",{recipient:actor.id,level,requestKey:id()});
    const journey={ws,client,query,one,command,staff,log,id,ref,base,browser,output,report,contexts,capture,
      h,p,c,p2,c2,campus,college,other,contacts,person,sibling,parent,relative,grant};
    log("Synthetic household and independent sessions",{roles:Object.values(staff).map(a=>a.role),household:h});
    await require("./qa-v4-sales.cjs")(journey);
    await require("./qa-v4-admissions.cjs")(journey);
    await require("./qa-v4-next.cjs").initialCheckpoints(journey);
    await require("./qa-v4-service.cjs")(journey);
    await require("./qa-v4-family.cjs")(journey);
    await require("./qa-v4-next.cjs")(journey);
    await require("./qa-v4-capacity.cjs")(journey);
    // NEXT
    journey.checkTerm();
  } finally{
    await Promise.allSettled(contexts.map(c=>c.close()));
    const ids=Object.values(staff).map(s=>s.id);
    try{
      // Remove all authentication material. Business history still names the
      // inactive synthetic actors until the isolated database is retired.
      await query("delete from app_auth.sessions where user_id=any($1::uuid[])",[ids]);
      await query("delete from app_auth.password_credentials where user_id=any($1::uuid[])",[ids]);
      const revoked=await query("update app_auth.accounts set disabled_at=now() where id=any($1::uuid[]) and not exists(select 1 from app_auth.sessions where user_id=accounts.id) and not exists(select 1 from app_auth.password_credentials where user_id=accounts.id) returning id",[ids]);
      report.identity.cleaned+=revoked.length;
      log("Test credentials removed",{accounts:revoked.length});
    }finally{await client.end();}
  }
};
