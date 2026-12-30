/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict");

module.exports=async({p,ctx,base,project,users,reader,outside,open,button,dialog,fill,choose,pick,read,date,language,shot})=>{
 const path="/product-improvement", url=base+path+"?project="+project;
 const get=(user,params)=>user.request.get(base+"/api"+path+"?project="+project+"&"+params);
 const check=async(label,loc)=>read(label,loc,path);
 const save=async()=>{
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
 const record=async(name,values)=>{await open(name);await fill(values);return save();};
 await p.setViewportSize({width:1440,height:960});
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
 const need=await save();
 await open("Approve need");await save();
 await open("Assess coverage");await pick("product");await choose("level","PARTIAL");
 const product=await dialog.locator('[name="product"]').inputValue();
 await fill({basis:"Regular calls",gap:"Late service",limits:"Current offer"});
 await save();
 await p.reload();
 await check("reviewed need and product assessment",button("Propose improvement"));
 await open("Propose improvement");
 const day=await dialog.locator('[name="starts"]').inputValue();
 await fill({title:"Earlier planning pilot",problem:"Timing",proposal:"Invite to early review",customerValue:"More time",
  businessValue:"Predictable service",limits:"Trial",criteria:"Earlier support",baseline:"Current schedule",
  comparison:"Equal enrollment periods",ends:day,reason:"Test timing"});
 const plan=await save();
 for(const other of [reader,outside])assert.ok([401,403].includes((await get(other,"view=board&focus="+plan.id)).status()));
 await record("Approve",{reason:"Proceed with pilot"});
 await record("Start implementation",{reason:"Team ready"});
 await open("Create task");await pick("owner",users.owner.name);await fill({due:date(3)+"T18:00"});await save();
 await open("Complete task");await save();
 await p.reload();
 await check("done task does not close pilot",p.getByText(/· Done ·/));
 const active=(await (await get(ctx,"view=board&focus="+plan.id)).json()).board[0];
 assert.equal(active.status,"IMPLEMENTING");assert.equal(active.tasks[0].status,"DONE");
 await record("Submit for review",{reason:"Review the evidence"});
 await check("observed enrollment link",p.getByRole("link",{name:/Current new enrollments/}));
 await open("Review impact");await choose("verdict","MISSED");
 await fill({actual:"Timing unchanged",limits:"One observation",reason:"Further work needed"});await save();
 await p.reload();
 await check("human conclusion after reload",p.getByText("Timing unchanged",{exact:true}));
 await p.locator('main a[href^="/products?focus="]').first().click();
 await dialog.getByRole("link",{name:"Improvements",exact:true}).click();
 await check("product to scoped board",p.getByRole("link",{name:/Earlier planning pilot/}));
 assert.equal(new URL(p.url()).searchParams.get("product"),product);
 await p.getByRole("link",{name:/Earlier planning pilot/}).click();
 await check("decision history",p.getByText("Proceed with pilot",{exact:true}));
 await shot("decision");
 await p.goto(url+"&view=board");
 await check("active customer intelligence board",p.getByRole("link",{name:/Earlier planning pilot/}));
 await p.locator('#main-navigation a[aria-current=page][aria-label="Customer Intelligence"]').waitFor();
 await shot("kanban");
 await p.goto(url+"&view=needs");
 await check("populated needs",p.getByRole("link",{name:/Early planning/}));
 await shot("needs");
 await p.goto(url+"&view=matrix&products="+product);
 await check("coverage comparison",p.locator('a[data-level="PARTIAL"]'));
 await shot("matrix");
 await language("zh-CN");await p.setViewportSize({width:375,height:812});
 await p.goto(url+"&view=matrix&products="+product);
 const cell=p.getByRole("link",{name:/部分满足 · v1/});
 await check("手机覆盖矩阵",cell);
 await shot("matrix-mobile");
 await p.locator(".mobile-menu").click();
 const activeMenu=p.locator('#main-navigation a[href="/customer-research"][aria-current="page"]');
 await activeMenu.click({trial:true});
 const rect=await activeMenu.boundingBox();
 assert.ok(rect&&rect.x>=0&&rect.x+rect.width<=375&&rect.y>=0&&rect.y+rect.height<=812);
 assert.equal(await activeMenu.getAttribute("aria-label"),"客户洞察");
 await shot("mobile-nav");
 await p.keyboard.press("Escape");
 await cell.focus();await cell.press("Enter");
 await check("键盘进入评估",p.getByText(/Regular calls/));
 assert.equal(new URL(p.url()).searchParams.get("focus"),need.id);
 await p.locator(".mobile-menu").click();
 await activeMenu.click();
 await p.waitForURL(u=>u.pathname==="/customer-research");
 await read("mobile commercial navigation",p.getByRole("heading",{name:"客户洞察",exact:true}));
};
