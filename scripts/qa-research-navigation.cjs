/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict");

module.exports=async({base,p,users,session,read,shot,observe})=>{
 const menu=p.locator('#main-navigation a[href="/customer-research"]');
 const active=async()=>{
  assert.equal(await menu.getAttribute("aria-label"),"Customer Intelligence");
  assert.match(await p.title(),/Customer Intelligence/);
  assert.ok(await menu.evaluate(a=>a.scrollWidth<=a.clientWidth+1));
  assert.equal(await menu.getAttribute("aria-current"),"page");
  assert.equal(await menu.locator("xpath=ancestor::div[contains(@class,'nav-group')]").locator("button.nav-space-heading").getAttribute("aria-expanded"),"true");
  assert.equal(await p.locator('#main-navigation a[href*="/product-improvement"]').count(),0);
 };
 const link=name=>p.locator("main nav").getByRole("link",{name,exact:true});
 const at=async name=>{
  await link(name).waitFor();
  assert.equal(await link(name).getAttribute("aria-current"),"page");
  await active();
 };
 const width=async width=>p.setViewportSize({width,height:900});
 await active();
 await shot("overview");
 await width(1920);
 await link("Research Projects").click();
 await at("Research Projects");
 await read("wide study board",p.locator('main form input[name=q]'));
 await shot("projects");
 await p.locator('main input[name=q]').fill("A long query without matches · 没有匹配项目的长文本");
 {
  await p.locator("main form.phase-filter").getByRole("button",{name:"Apply"}).click();
  await p.getByText(/No matching projects/).waitFor();
  assert.ok(!new URL(p.url()).searchParams.has("status")&&!new URL(p.url()).searchParams.has("method"));
  await p.goto(p.url()+"&status=&method=");
  await p.getByText(/No matching projects/).waitFor();
  await shot("no-matches");
  await p.locator("main form.phase-filter").getByRole("link",{name:"Reset"}).click();
  await p.waitForURL(u=>!u.searchParams.has("q"));
  await at("Research Projects");
 }
 await width(1280);
 await link("Customer Needs").click();
 await at("Needs Library");
 const form=p.locator("main form.phase-filter");
 await read("needs filters",form,"/product-improvement");
 const box=form.locator('[data-picker=project] input[role=combobox]');
 const y=async()=>form.evaluate(f=>f.offsetHeight);
 const height=await y();
 assert.equal(await form.locator(".multi-selection-summary").count(),0);
 const geometry=await form.locator('input[name=q], .search-field, select, button[type=submit]').evaluateAll(els=>els.map(e=>[e.offsetHeight,e.getBoundingClientRect().y]));
 assert.ok(geometry.every(([h])=>h===geometry[0][0]),JSON.stringify(geometry));
 assert.ok(geometry.slice(0,4).every(([,top])=>Math.abs(top-geometry[0][1])<2),JSON.stringify(geometry));
 await box.fill("nonexistent study xxyyzz");
 await form.locator(".select-empty:not([role])").waitFor();
 assert.equal(await y(),height);
 await box.press("Escape");
 assert.equal(await box.getAttribute("aria-expanded"),"false");
 await box.press("ArrowDown");
 await form.getByRole("option").first().waitFor();
 await box.press("Enter");
 await form.locator('[name=project]').waitFor({state:"attached"});
 await form.locator('button[type=submit]').click();
 await p.waitForURL(u=>u.searchParams.has("project"));
 await at("Needs Library");
 await link("Coverage Matrix").click();
 await at("Coverage Matrix");
 await form.locator(".multi-selection-summary").waitFor();
 await width(1024);
 await link("Product Improvement").click();
 await at("Product Improvement");
 await read("plan board",form,"/product-improvement");
 await link("Need Categories").click();
 await at("Need Categories");
 await p.reload();await at("Need Categories");
 await p.goBack();await at("Product Improvement");
 await p.goForward();await at("Need Categories");
 await width(768);
 await link("Needs Library").click();await at("Needs Library");
 await form.getByRole("link",{name:"Reset"}).click();
 await p.waitForURL(u=>!u.searchParams.has("project"));
 await read("tablet reset",form,"/product-improvement");
 await width(390);
 await read("mobile needs",form,"/product-improvement");
 await shot("mobile-library");
 await width(1440);
 await p.locator(".sidebar-collapse").click();
 await p.locator(".sidebar-collapsed").waitFor();await active();
 await p.locator(".sidebar-collapse").click();
 await menu.click();await at("Overview");
 await p.goto(base+"/products");
 await p.getByRole("button",{name:"Product board",exact:true}).click();
 await read("product cards",p.locator(".product-catalog-card"),"/products");
 await p.getByRole("link",{name:"Performance",exact:true}).first().click();
 await read("product filters",form,"/products");
 await shot("performance");
 const drill=p.locator('main a[href*="detail="]').first();
 await drill.click();await p.waitForURL(u=>u.searchParams.has("detail"));
 await read("performance drill",form,"/products");
 await p.goBack();await form.waitFor();
 const finance=await session(users.finance);
 try{
  const page=await finance.newPage();observe(page);
  await page.goto(base+"/finance");
  await page.locator("#main-navigation").waitFor();
  assert.equal(await page.locator('#main-navigation a[href="/customer-research"]').count(),0);
  for(const path of ["customer-research","product-improvement"]){
   assert.equal((await finance.request.get(base+"/api/"+path)).status(),403);
  }
 }finally{await finance.close();}
 await p.goto(base+"/customer-research");await at("Overview");
};
