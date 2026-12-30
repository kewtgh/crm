/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict");

module.exports=async({browser,base,report,observe,output})=>{
 assert.equal(base,"http://127.0.0.1:37952");
 const users=JSON.parse(process.env.QA_RESEARCH_USERS),existing=process.env.QA_RESEARCH_PROJECT;
 const route="/customer-research",api="/api/customer-research";
 const session=async user=>{
  const ctx=await browser.newContext({viewport:{width:1440,height:960}});
  await ctx.addCookies([{name:"crm_session",value:user.token,url:base,httpOnly:true},{name:"crm_csrf",value:user.csrf,url:base}]);
  return ctx;
 };
 const ctx=await session(users.owner),reader=await session(users.reader),outside=await session(users.outside);
 const p=await ctx.newPage();observe(p);p.setDefaultTimeout(5500);
 const shot=name=>p.screenshot({path:require("node:path").join(output,name+".png")});
 const button=(name,root=p)=>root.getByRole("button",{name,exact:true});
 const tab=async name=>p.getByRole("navigation").getByRole("link",{name,exact:true}).last().click();
 const dialog=p.getByRole("dialog");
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
  const r=await ctx.request.patch(base+"/api/settings",{headers:{origin:base,"x-csrf-token":users.owner.csrf},data:{section:"locale",locale}});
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
  await language("en");
  const get=(who,params)=>who.request.get(base+api+"?"+new URLSearchParams(params));
  assert.ok([401,403].includes((await get(outside,{project:existing})).status()));
  assert.equal((await (await get(reader,{project:existing,view:"evidence",kind:"FEEDBACK"})).json()).total,0);
  const restrictedPage=await reader.newPage();
  observe(restrictedPage);
  await restrictedPage.goto(base+route+"?project="+existing+"&view=evidence&kind=FEEDBACK");
  await restrictedPage.locator("main form.phase-filter").waitFor();
  assert.doesNotMatch(await restrictedPage.locator("main").innerText(),/Review timing matters|Private raw feedback/);
  await restrictedPage.close();
  await p.goto(base+route+"?project="+existing);
  await p.locator('main a[href*="bucket=reviewed"]').click();
  await read("reviewed versions only",p.getByRole("link",{name:"Show all",exact:true}));
  assert.equal(await p.locator("main article").count(),3);
  await p.goto(base+route+"?view=evidence&kind=FEEDBACK&project="+existing);
  await read("authorized feedback",p.getByText("Review timing matters"));
  await shot("evidence");
  assert.doesNotMatch(await p.locator("body").innerText(),/Private raw feedback/);
  await p.goto(base+route+"?view=evidence&project="+existing);
  await p.getByRole("link",{name:"Next",exact:true}).click();
  await p.reload();
  await read("evidence page two",p.getByRole("link",{name:"Previous",exact:true}));
  assert.equal(await p.locator("main article").count(),3);
  await p.goto(base+route);
  await read("portfolio",button("New project"));
  await require("./qa-research-navigation.cjs")({base,p,users,session,read,shot,observe});
  await open("New project");
  await fill({name:"Study cadence",question:"When do families need advice?",objective:"Plan check-ins",audience:"Families",ends:date(20),expected:"10"});
  await pick("products");
  const {project}=await save();
  await open("Change stage");await choose("status","IN_PROGRESS");await save();
  await tab("Members");await open("Assign member");await pick("id",users.reviewer.name);await choose("role","REVIEWER");await save();
  await read("reviewer assigned",p.locator("article").getByText(users.reviewer.name,{exact:true}));
  assert.equal((await get(reader,{project})).status(),403);
  await tab("Participants");await open("Add participant");
  await choose("kind","ANONYMOUS");await choose("status","JOINED");
  await fill({recruitment:"Public forum",protocol:"SYNTH-V1",scope:"Study pacing",validUntil:date(7),retainUntil:date(20)});
  await dialog.locator('[name="adult"]').check();await save();
  await open("Add evidence");await fill({summary:"An adult requested earlier planning."});await save();
  await p.getByText("An adult requested earlier planning.",{exact:true}).waitFor();
  await p.reload();await read("interview persisted",p.getByText("An adult requested earlier planning."));
  await tab("Findings");await open("New finding");
  await fill({title:"Earlier check-ins",narrative:"Some families prefer early contact",limits:"One interview"});
  await pick("support");await save();await review();
  await tab("Segments & personas");await open("Segment");
  await fill({title:"Early planners",narrative:"Planning in advance",limits:"Small study",goals:"Early decisions",decisions:"Timeline",
    stage:"Secondary",customerRole:"Buyer",needs:"Guidance",inclusion:"Planning",exclusion:"Graduates"});
  await pick("support");await save();await review();
  await p.setViewportSize({width:375,height:812});await open("Persona");
  await fill({title:"Planning advocate",narrative:"Long planning horizon",limits:"Local findings",goals:"Ready on time",decisions:"Schedule",
   jobs:"Compare milestones",pain:"Time pressure",barriers:"Unclear timing",expectations:"Timely advice"});
  await pick("segment");await pick("findings");
  const geometry=await dialog.evaluate(d=>[d.clientWidth,d.scrollWidth]);assert.ok(geometry[1]<=geometry[0]+1,JSON.stringify(geometry));
  await save();await review();
  await p.reload();
  await read("mobile persona with finding",p.getByText("Planning advocate",{exact:true}));
  await p.getByRole("link",{name:/Finding.*Earlier check-ins/}).click();
  await p.getByText("Earlier check-ins",{exact:true}).waitFor();
  await p.goBack();
  await read("source and back",p.getByText("Planning advocate",{exact:true}));
  const checkImprovement=require("./qa-product-improvement.cjs");
  await checkImprovement({p,ctx,base,project,users,reader,outside,open,button,dialog,fill,choose,pick,read,date,language,shot});
  await p.goto(base+route+"?view=profiles&project="+project);await p.reload();await read("中文画像",p.getByText("细分与画像",{exact:true}));
  await tab("参与者");await open("撤回授权");await save();
  await tab("待复核");await read("撤回后复核",p.getByText("建立替代版本",{exact:true}));
  assert.equal(await p.locator("main article").count(),3);
  assert.equal((await (await get(ctx,{view:"profiles",project})).json()).total,0);
  assert.equal((await (await ctx.request.get(base+"/api/product-improvement?view=board&project="+project)).json()).total,0);
  await p.setViewportSize({width:1440,height:960});
  await p.goto(base+route+"?view=projects&q=Study&status=IN_PROGRESS");await p.reload();
  await read("中文项目筛选",p.getByText("Study cadence",{exact:true}));
  assert.match(await p.title(),/客户洞察/);
  await p.locator('#main-navigation [aria-current="page"][aria-label="客户洞察"]').waitFor();
  await p.getByRole("heading",{name:"客户洞察",exact:true}).waitFor();
  await shot("projects-zh");
  await tab("客户需求");
  await read("中文需求库",p.getByRole("link",{name:"需求库",exact:true}),"/product-improvement");
 }finally{
  await ctx.close();await reader.close();await outside.close();
 }
};
