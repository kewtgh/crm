/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict");

module.exports=async({browser,base,report,observe,output})=>{
 assert.equal(base,"http://127.0.0.1:37952");
 const users=JSON.parse(process.env.QA_RESEARCH_USERS);
 const route="/customer-research",api="/api/customer-research";
 const session=async user=>{
  const ctx=await browser.newContext({viewport:{width:1440,height:900}});
  await ctx.addCookies([{name:"crm_session",value:user.token,url:base,httpOnly:true},{name:"crm_csrf",value:user.csrf,url:base}]);
  return ctx;
 };
 const {filter,p2,expected,contract,enrollment}=JSON.parse(process.env.QA_PHASE9);
 const seats=new Map();
 let ctx,p,dialog,user;
 const use=async role=>{
   user=users[role];
   if(!seats.has(role)){
     const tab=await (await session(user)).newPage();
     observe(tab);tab.setDefaultTimeout(6500);
     seats.set(role,tab);
     ctx=tab.context();await language("en");
   }
   p=seats.get(role);ctx=p.context();dialog=p.getByRole("dialog");
 };
 const shot=async name=>p.screenshot({path:require("node:path").join(output,name+".png")});
 const get=(key,params,apiPath=api)=>seats.get(key).request.get(base+apiPath+"?"+new URLSearchParams(params));
 const restricted=async response=>assert.ok([401,403].includes((await response).status()));
 const button=(name,root=p)=>root.getByRole("button",{name,exact:true});
 const tab=async name=>p.getByRole("navigation").getByRole("link",{name,exact:true}).last().click();

 const fill=async fields=>{
  for(const [key,text] of Object.entries(fields)){
   await dialog.locator('[name="'+key+'"]').fill(text);
   await dialog.locator('[name="'+key+'"]').press("Tab");
  }
 };
 const choose=async(name,value)=>dialog.locator('select[name="'+name+'"]').selectOption(value);
 const pick=async (name,q="")=>{
  const box=dialog.locator('[data-picker="'+name+'"]'),input=box.getByRole("combobox");
  await input.click();
  if(q)await input.fill(q);
  await box.getByRole("option").first().click();
  if(await input.getAttribute("aria-expanded")==="true")await input.press("Escape");
 };
 const read=async(label,selector,path=route)=>{
  await selector.first().waitFor();
  const width=await p.evaluate(()=>[document.documentElement.clientWidth,document.documentElement.scrollWidth]);
  assert.ok(width[1]<=width[0]+1,`${label} overflow ${width}`);
  report.pages.push({route:path,label,viewport:p.viewportSize(),width});
  console.log("Verified",label);
 };
 const save=async()=>{
  const response=p.waitForResponse(r=>r.url().endsWith(api)&&r.request().method()==="POST");
  await dialog.locator('button[type="submit"]').click();
  const res=await response,item=await res.json();
  assert.equal(res.status(),200,item.code);
  await dialog.waitFor({state:"hidden"});
  await p.waitForURL(u=>u.searchParams.get("project")===item.project);
  await p.locator('main [aria-current=page]').last().waitFor();
  return item;
 };
 const language=async locale=>{
  const r=await ctx.request.patch(base+"/api/settings",{headers:{origin:base,"x-csrf-token":user.csrf},data:{section:"locale",locale}});
  assert.equal(r.status(),200);
  await ctx.addCookies([{name:"lumina-locale",value:locale,url:base}]);
 };
 const date=days=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
 const open=async name=>button(name).click();
 const review=async()=>{
  await open("Review version");await dialog.locator('[name="checked"]').check();await save();
  await p.locator("article").getByText("Reviewed",{exact:true}).first().waitFor();
 };

 try{
  await use("owner");
  await p.goto(base+"/products");
  await read("catalogue",button("Product board"),"/products");
  await open("Product board");
  await read("cards",button("Product list"),"/products");
  await p.locator(".product-catalog-card").getByText("Cadence Academy",{exact:true}).first().waitFor();
  await shot("catalogue");
  await p.getByRole("link",{name:"Performance",exact:true}).first().click();
  const reportUrl=base+"/products?view=performance&"+new URLSearchParams(filter);
  await p.goto(reportUrl);
  const perf="/api/product-performance";
  const totals=await (await get("owner",filter,perf)).json();
  for(const key of ["revenue","commission","feedback"]){
    assert.equal(Number(totals.totals[key]),expected[key]);
    const result=await (await get("owner",{...filter,detail:key},perf)).json();
    assert.equal(result.detailCount,1);
    assert.equal(Number(result.details[0].amount),expected[key]);
    const id=key==="revenue"?contract:enrollment;
    assert.equal(result.details[0].id,id);
    const link=p.locator('main a[href*="detail='+key+'"]').first();
    await read(key+" combined",link,"/products");
    assert.match(await link.innerText(),new RegExp("\\b"+expected[key]+"(?:\\.00)?\\b"));
    await link.click();
    const ref=p.locator('main a[href$="focus='+id+'"]').first();
    await read(key+" drill",ref,"/products");
    if(key==="revenue")await shot("posted");
    await ref.click();
    await p.waitForURL(u=>u.searchParams.get("focus")===id&&!u.pathname.endsWith("products"));
    await p.locator("main h1").first().waitFor();
    await p.goBack();
    await ref.waitFor();await p.reload();
    await p.locator('main a[href$="focus='+id+'"]').first().waitFor();
    await p.goto(reportUrl);
  }
  await use("finance");
  const financeResponse=await p.goto(base+"/finance");await read("finance desk",p.locator("main h1"),"/finance");
  const labels=await p.evaluate(html=>{
   const titles=doc=>Array.from(doc.querySelectorAll(".finance-collection-chart svg title"),e=>e.textContent);
   return [titles(new DOMParser().parseFromString(html,"text/html")),titles(document)];
  },await financeResponse.text());
  assert.ok(labels[0].length>=3&&labels[0].every(Boolean));
  assert.deepEqual(labels[0],labels[1]);
  await shot("finance");
  await restricted(get("finance",{}));
  await use("assignee");
  const limited=await get("assignee",filter,perf);
  if(limited.ok()){
    const values=await limited.json();
    for(const key of ["revenue","commission","feedback","receipts"])assert.equal(values.totals[key],undefined);
  }else await restricted(limited);
  await use("outsider");await restricted(get("outsider",filter,perf));
  await use("owner");
  assert.equal((await (await get("owner",{view:"projects"})).json()).total,0);
  await p.goto(base+route);
  await read("portfolio",button("New project"));
  await open("New project");
  await fill({name:"Study cadence",question:"When do families need advice?",objective:"Plan check-ins",audience:"Families",ends:date(20),expected:"10"});
  await pick("products","Cadence");
  const {project}=await save();
  await open("Change stage");await choose("status","IN_PROGRESS");await save();

  await tab("Members");
  for(const [member,role] of [["reviewer","REVIEWER"],["decision","REVIEWER"],["researcher","RESEARCHER"],["viewer","VIEWER"]]){
   await open("Assign member");await pick("id",users[member].name);await choose("role",role);await save();
   await read("assigned "+member,p.locator("article").getByText(users[member].name,{exact:true}));
  }
  const go=async(role,view)=>{
    await use(role);
    await p.goto(base+route+"?view="+view+"&project="+project);
  };
  await use("catalog");
  await p.goto(base+"/products");
  await read("independent catalogue reader",button("Product board"),"/products");
  await restricted(get("catalog",{project}));
  await use("viewer");
  await restricted(get("viewer",{project,view:"evidence"}));
  await go("researcher","overview");
  await p.setViewportSize({width:1280,height:820});
  await tab("Participants");await open("Add participant");
  await choose("kind","ANONYMOUS");await choose("status","JOINED");
  await fill({recruitment:"Public forum",protocol:"SYNTH-V1",scope:"Study pacing",validUntil:date(7),retainUntil:date(20)});
  await dialog.locator('[name="adult"]').check();await save();
  await open("Add evidence");await fill({summary:"An adult requested earlier planning."});await save();
  await p.getByText("An adult requested earlier planning.",{exact:true}).waitFor();
  await p.reload();await read("interview persisted",p.getByText("An adult requested earlier planning."));

  await go("owner","participants");
  await open("Add participant");await choose("kind","STUDENT");
  await pick("id","Learner");await pick("respondent","Guardian");
  await choose("participation","DECISION_MAKER");await choose("status","JOINED");
  await dialog.getByRole("checkbox",{name:/Minor,/}).check();
  await pick("guardian","Guardian");
  await fill({recruitment:"Service panel",protocol:"SYNTH-V1",scope:"Review timing and service improvement",
    guardianRef:"EX-G",assentRef:"EX-A",validUntil:date(7),retainUntil:date(20)});
  await dialog.locator('[name="reuse"]').check();await save();
  await tab("Evidence");await open("Add evidence");await pick("participant","STUDENT");
  await choose("kind","FEEDBACK");await choose("method","FEEDBACK");await pick("id");
  await fill({summary:"The current schedule works for another family."});await save();
  await read("authorized report reference",p.getByText("The current schedule works for another family."));
  assert.doesNotMatch(await p.locator("main").innerText(),/Private raw feedback/);
  assert.equal((await (await get("researcher",{project,view:"evidence",kind:"FEEDBACK"})).json()).total,0);
  await shot("evidence");
  const approveDocument=async()=>{
    const dest=p.url();
    await use("reviewer");await p.goto(dest);await review();
    await use("owner");await p.goto(dest);
  };
  await tab("Findings");await open("New finding");
  await fill({title:"Earlier check-ins",narrative:"Some families prefer early contact",limits:"Limited panel"});
  await pick("support","adult");await pick("counter","current schedule");await save();await approveDocument();
  await tab("Segments & personas");await open("Segment");
  await fill({title:"Early planners",narrative:"Planning in advance",limits:"Small study",goals:"Early decisions",decisions:"Timeline",
    stage:"Secondary",customerRole:"Buyer",needs:"Guidance",inclusion:"Planning",exclusion:"Graduates"});
  await pick("support","current schedule");await save();await approveDocument();
  await p.setViewportSize({width:375,height:812});await open("Persona");
  await fill({title:"Planning advocate",narrative:"Long planning horizon",limits:"Local findings",goals:"Ready on time",decisions:"Schedule",
   jobs:"Compare milestones",pain:"Time pressure",barriers:"Unclear timing",expectations:"Timely advice"});
  await pick("segment");await pick("findings");
  const geometry=await dialog.evaluate(d=>[d.clientWidth,d.scrollWidth]);assert.ok(geometry[1]<=geometry[0]+1,JSON.stringify(geometry));
  await save();await approveDocument();
  await p.reload();
  await read("mobile persona with finding",p.getByText("Planning advocate",{exact:true}));
  await p.getByRole("link",{name:/Finding.*Earlier check-ins/}).click();
  await p.getByText("Earlier check-ins",{exact:true}).waitFor();
  await p.goBack();
  await read("source and back",p.getByText("Planning advocate",{exact:true}));await shot("persona");

  {
 const path="/product-improvement", url=base+path+"?project="+project;
 const check=async(label,loc)=>read(label,loc,path);
 const apply=async()=>{
  const box=dialog.locator('[name="checked"]');
  if(await box.count())await box.check();
  const [res]=await Promise.all([
   p.waitForResponse(r=>r.request().method()==="POST"&&["/api"+path,"/api/tasks"].includes(new URL(r.url()).pathname)),
   dialog.locator('button[type=submit]').click()
  ]);
  const value=await res.json();
  assert.equal(res.status(),200,value.code);
  await dialog.waitFor({state:"hidden"});
  await p.locator("main [aria-current=page]").last().waitFor();
  return value;
 };
 const record=async(name,values)=>{await open(name);await fill(values);return apply();};
 await p.setViewportSize({width:1440,height:900});
 await p.goto(url+"&view=categories");
 await record("New category",{name:"Continuity",description:"Service timeline"});
 await check("workspace vocabulary",p.getByRole("heading",{name:"Continuity"}));
 await p.goto(base+"/customer-research?view=findings&project="+project);
 await p.getByRole("link",{name:"Use for a need"}).click();
 await open("New need");
 await pick("category","Continuity");
 await pick("profiles","Planning advocate");
 assert.equal(await dialog.locator('[name="support"]').count(),1);
 await fill({title:"Early planning",problem:"Late guidance",jobs:"Compare services",audience:"Families",
   workaround:"Make calls",limits:"One study",purpose:"SYNTH-V1"});
 await choose("importance","HIGH");
 const need=await apply();
 await open("Approve need");await apply();
 await open("Assess coverage");await pick("product","Cadence");await choose("level","PARTIAL");
 const product=await dialog.locator('[name="product"]').inputValue();
 await fill({basis:"Regular calls",gap:"Late service",limits:"Current offer"});
 await apply();
 await p.reload();
 await check("reviewed need and product assessment",button("Propose improvement"));
 await open("Assess coverage");await pick("product","Workshop");await choose("level","FULL");
 await fill({basis:"Scheduled reviews",gap:"None noted",limits:"Workshop only"});await apply();
 await p.goto(url+"&view=matrix&products="+product+","+p2);
 await check("two products one need",p.getByRole("region",{name:"Opportunity matrix"}));
 await shot("matrix");
 await p.locator('main a[href*="focus='+need.id+'"]').first().press("Enter");
 const pilot=p.locator("article").filter({hasText:"Regular calls"}).getByRole("button",{name:"Propose improvement"});
 await pilot.click();
 await dialog.locator('[name="independent"]').check();await pick("cohort");
 const day=await dialog.locator('[name="starts"]').inputValue();
 await fill({title:"Earlier planning pilot",problem:"Timing",proposal:"Invite to early review",customerValue:"More time",
  businessValue:"Predictable service",limits:"Trial",criteria:"Earlier support",baseline:"Current schedule",
  comparison:"Equal enrollment periods",ends:day,reason:"Test timing"});
 const plan=await apply();
 assert.equal(await button("Approve").count(),0);
 const planPage=p.url();
 for(const key of ["assignee","viewer","outsider","catalog"])await restricted(get(key,{view:"board",project,focus:plan.id},"/api"+path));
 await use("decision");
 await p.goto(base+"/products");await p.getByRole("link",{name:"Improvements",exact:true}).first().click();
 await check("decision queue",p.getByRole("link",{name:/Earlier planning pilot/}));
 await shot("kanban");
 await p.setViewportSize({width:390,height:844});
 const card=p.getByRole("link",{name:/Earlier planning pilot/});
 await check("compact board",card);
 await card.evaluate(e=>e.scrollIntoView({block:"center"}));
 await shot("board-mobile");
 await card.press("Enter");
 await p.setViewportSize({width:1440,height:900});
 await record("Approve",{reason:"Proceed with pilot"});
 await record("Start implementation",{reason:"Team ready"});
 await open("Create task");await pick("owner",users.assignee.name);await fill({due:date(3)+"T18:00"});await apply();

 await use("assignee");await p.goto(base+"/tasks");
 const task=p.locator(".task-work-row").first();
 await read("assigned task",task,"/tasks");
 assert.doesNotMatch(await p.locator("main").innerText(),/Planning advocate|Earlier planning pilot|Study cadence|Private raw|current schedule/);
 await shot("assignee");
 const completed=p.waitForResponse(r=>r.request().method()==="PATCH"&&r.url().includes("/api/tasks/"));
 await task.getByRole("button").click();
 assert.equal((await completed).status(),200);
 await task.waitFor({state:"hidden"});await p.reload();await task.waitFor({state:"hidden"});
 await use("decision");
 await p.reload();
 await check("done task does not close pilot",p.getByText(/· Done ·/));
 const active=(await (await get("decision",{project,view:"board",focus:plan.id},"/api"+path)).json()).board[0];
 assert.equal(active.status,"IMPLEMENTING");assert.equal(active.tasks[0].status,"DONE");
 await record("Submit for review",{reason:"Review the evidence"});
 await check("observed enrollment link",p.getByRole("link",{name:/Current new enrollments/}));

 const verify=p.url();
 await go("owner","evidence");await open("Add evidence");
 await pick("participant","ANONYMOUS");await fill({summary:"Timing still unchanged after trial."});await save();
 await tab("Findings");await open("New finding");
 await fill({title:"Trial timing",narrative:"No reported improvement yet",limits:"One follow-up"});
 await pick("support","unchanged");await save();await approveDocument();
 await use("owner");await p.goto(planPage);
 await check("proposer readback",p.getByText(/Independent decision/));
 assert.equal(await button("Review impact").count(),0);
 await use("decision");await p.goto(verify);
 await check("partial day notice",p.getByText(/Today is partial/));
 await open("Review impact");await pick("finding","Trial timing");await fill({purpose:"SYNTH-V1"});await choose("verdict","MISSED");
 await fill({actual:"Timing unchanged",limits:"One observation",reason:"Further work needed"});await apply();
 await p.reload();
 await check("human conclusion after reload",p.getByText("Timing unchanged",{exact:true}));
 await shot("review");
 await p.locator('main a[href^="/products?focus="]').first().click();
 await dialog.getByRole("link",{name:"Improvements",exact:true}).click();
 await check("product to scoped board",p.getByRole("link",{name:/Earlier planning pilot/}));
 assert.equal(new URL(p.url()).searchParams.get("product"),product);
 await p.getByRole("link",{name:/Earlier planning pilot/}).click();
 await check("decision history",p.getByText("Proceed with pilot",{exact:true}));
 await language("zh-CN");await p.setViewportSize({width:375,height:812});
 await p.goto(url+"&view=matrix&products="+product+","+p2);
 const cell=p.getByRole("link",{name:/部分满足 · v1/});
 await check("手机覆盖矩阵",cell);
 await cell.evaluate(e=>e.scrollIntoView({block:"center"}));await shot("matrix-mobile");await cell.focus();await cell.press("Enter");
 await check("键盘进入评估",p.getByText(/Regular calls/));
 assert.equal(new URL(p.url()).searchParams.get("focus"),need.id);

  }
 }catch(e){
  if(p)await shot("last-step").catch(()=>{});
  throw e;
 }finally{
  for(const page of seats.values())await page.context().close();
 }
};
