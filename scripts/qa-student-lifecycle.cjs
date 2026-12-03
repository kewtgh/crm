/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const path = require("node:path");
const {randomUUID} = require("node:crypto");
const {Client} = require("pg");

async function seed(admin, owner, workspace) {
  const suffix=randomUUID().slice(0,6);
  const year=4000+Number.parseInt(suffix.slice(0,3),16);
  const fromYear=`${year}-${year+1}`, toYear=`${year+1}-${year+2}`;
  const contact = async (zh, en, type = "CONTACT") => (await admin.query(`insert into public.contacts
    (workspace_id,owner_id,created_by,name_zh,name_en,contact_type,email) values($1,$2,$2,$3,$4,$5,$6) returning id`,
  [workspace,owner,`${zh} ${suffix}`,`${en} ${suffix}`,type,`${randomUUID()}@example.test`])).rows[0].id;
  const student = async (id, grade) => (await admin.query(`insert into public.students
    (workspace_id,owner_id,created_by,person_id,current_grade,academic_year) values($1,$2,$2,$3,$4,$5) returning id`,
  [workspace,owner,id,grade,fromYear])).rows[0].id;
  const first = await student(await contact("合成同名学生", "Fictional Namesake", "PARENT"), "G5");
  const second = await student(await contact("合成同名学生", "Fictional Namesake", "SCHOOL_STAFF"), "G6");
  const activeContact = await contact("合成联系人", "Fictional Contact");
  const removedContact = await contact("历史删除学员", "Fictional Removed Student", "STUDENT");
  const removedStudent = await student(removedContact, "G5");
  const unnamedContact = await contact("缺名测试记录", "Fictional Missing Name");
  const unnamedStudent = await student(unnamedContact, "G4");
  const recycleStudent = await student(await contact("回收学生档案", "Fictional Recycled Student"), "G7");
  const plainContact = await contact("分类测试联系人", "Fictional Classified Contact", "STUDENT");
  await admin.query("update public.students set archived_at=clock_timestamp(),status='ARCHIVED' where id=$1",[recycleStudent]);
  await admin.query("update public.contacts set archived_at=clock_timestamp() where id=$1",[removedContact]);
  await admin.query("update public.contacts set name_zh='',name_en='',archived_at=clock_timestamp() where id=$1",[unnamedContact]);
  const {id:batch} = (await admin.query(`insert into public.progression_batches
    (workspace_id,from_academic_year,to_academic_year,status,created_by,idempotency_key)
    values($1,$4,$5,'APPLIED',$2,$3) returning id`,[workspace,owner,randomUUID(),fromYear,toYear])).rows[0];
  await admin.query(`insert into public.progression_batch_items(workspace_id,batch_id,student_id,from_grade,to_grade,action,selected,status,student_updated_at)
    select $1,$2,id,current_grade,'G8','ADVANCE',true,'APPLIED',updated_at from public.students where id=any($3::uuid[])`,
  [workspace,batch,[first,second,removedStudent,unnamedStudent]]);
  return {first,second,activeContact,removedContact,removedStudent,unnamedContact,unnamedStudent,recycleStudent,plainContact,batch,suffix,fromYear,toYear};
}

function cookies(identity,base,locale) {
  return [
    {name:"crm_session",value:identity.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},
    {name:"crm_csrf",value:identity.token.csrf_token,url:base,httpOnly:false,sameSite:"Lax"},
    {name:"lumina-locale",value:locale,url:base,sameSite:"Lax"},
  ];
}

module.exports = async ({browser,base,output,report,createIdentity}) => {
  const before = process.env.QA_STUDENT_BASELINE === "1";
  const database = new URL(process.env.DATABASE_ADMIN_URL);
  assert.equal(database.hostname,"127.0.0.1");
  assert.equal(database.pathname,before?"/lumina_student_lifecycle_test":"/lumina_student_lifecycle_final");
  assert.ok(["localhost","127.0.0.1"].includes(new URL(base).hostname));
  const admin = new Client({connectionString:database.href});
  await admin.connect();
  const contexts = [];
  const accounts = [];
  const account = async (role,label) => {
    const identity=await createIdentity(role,label);
    accounts.push(identity.id);
    return identity;
  };
  const ws = process.env.CRM_WORKSPACE_ID;
  try {
    const owner = await account("SUPER_ADMIN","identity-owner");
    const english = await account("SUPER_ADMIN","identity-en");
    await admin.query("insert into public.user_preferences(user_id,workspace_id,locale) values($1,$2,'en') on conflict(user_id) do update set locale=excluded.locale",[english.id,ws]);
    const data = await seed(admin,owner.id,ws);
    require("tsx/cjs");
    const messages = {en:require("../lib/i18n/locales/en.ts").en,zhCN:require("../lib/i18n/locales/zh-CN.ts").zhCN};
    const travelers = await Promise.all([[1366,"en"],[390,"zhCN"]].map(async ([width,locale]) => {
      const context = await browser.newContext({viewport:{width,height:900},locale:locale==="en"?"en":"zh-CN"});
      contexts.push(context);
      await context.addCookies(cookies(locale==="en"?english:owner,base,locale==="en"?"en":"zh-CN"));
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      return {page,context,width,msg:messages[locale]};
    }));
    const shot = async (page,label,width) => {
      const filename = `${before?"before":"after"}-${label}-${width}.png`;
      await page.screenshot({path:path.join(output,filename),animations:"disabled",timeout:8000});
      report.pages.push({label,route:new URL(page.url()).pathname,viewport:{width,height:900},screenshot:filename});
    };
    await Promise.all(travelers.map(async ({page,context,width,msg}) => {
      await page.goto(`${base}/progression`,{waitUntil:"domcontentloaded"});
      const correction = page.locator(".academic-correction");
      const label = msg["education.academicStudent"] ?? (width===390 ? "学生" : "Student");
      const select = async id => {
        try {
          await correction.getByRole("button",{name:label,exact:true}).click();
          const combo=correction.getByRole("combobox",{name:label});
          const response=page.waitForResponse(result=>{
            const request=new URL(result.url());
            return request.pathname==="/api/search/related"&&request.searchParams.get("q")===data.suffix;
          },{timeout:5000});
          await combo.fill(data.suffix);
          const answer=await response;
          assert.equal(answer.status(),200);
          assert.ok((await answer.json()).items.some(item=>item.value===`STUDENT:${id}`),"Student present in the actual related search response");
          await correction.getByRole("option").filter({hasText:id===data.first?"G5":"G6"}).filter({hasText:width===390?"合成同名学生":"Fictional Namesake"}).click();
        } catch(error) {
          await shot(page,"selector-failure",width);
          throw error;
        }
      };
      await select(data.first);
      const preview = correction.locator(".workspace-placement-preview");
      await preview.waitFor();
      assert.match(await preview.textContent(),/G5/);
      if (!before) {
        assert.equal(await preview.getByRole("link").getAttribute("href"),`/students?focus=${data.first}`);
        assert.equal(await correction.getByRole("button",{name:msg["education.clearStudent"],exact:true}).count(),1);
        assert.equal(await correction.getByRole("link",{name:msg["common.details"],exact:true}).count(),0);
      }
      await shot(page,"placement",width);
      if (!before) {
        let release, fetched;
        const delay = new Promise(resolve=>{release=resolve;});
        const readStarted = new Promise(resolve=>{fetched=resolve;});
        const identityURL = `**/api/education?resource=studentDetail&id=${data.second}`;
        await page.route(identityURL,async route=>{
          const response=await route.fetch();
          fetched(); await delay;
          await route.fulfill({response}).catch(()=>{});
        },{times:1});
        await select(data.second); await readStarted;
        await correction.getByRole("button",{name:msg["education.clearStudent"],exact:true}).click();
        release(); await preview.waitFor({state:"hidden"});
        assert.equal(await correction.getByRole("button",{name:msg["common.edit"],exact:true}).isDisabled(),true);
        await select(data.first);
        await preview.locator(`a[href="/students?focus=${data.first}"]`).waitFor();
      }
      await page.locator(".v200-list article").filter({hasText:data.fromYear}).getByRole("button",{name:msg["progression.review"],exact:true}).click();
      const batch = page.getByRole("dialog");
      await batch.waitFor();
      if (!before) {
        for (const id of [data.first,data.second]) await batch.locator(`a[href="/students?focus=${id}"]`).waitFor();
        assert.equal(await batch.locator(`a[href*="${data.removedStudent}"]`).count(),0);
        await batch.locator(".progression-item").filter({hasText:width===390?"历史删除学员":"Fictional Removed Student"}).getByText(msg["education.deletedStudent"],{exact:true}).waitFor();
        await batch.locator(".progression-item").filter({hasText:"G4 → G8"}).getByText(msg["education.deletedStudent"],{exact:true}).waitFor();
        assert.doesNotMatch(await batch.innerText(),new RegExp(`${data.unnamedStudent}|${data.unnamedContact}`));
        assert.equal(await batch.locator('input[name="selected"]').count(),0);
      }
      await shot(page,"history",width);
      if(!before&&width===1366) {
        await batch.locator(`a[href="/students?focus=${data.second}"]`).click();
        await page.waitForURL(url=>url.pathname==="/students"&&url.searchParams.get("focus")===data.second);
        await page.getByRole("heading",{level:1,name:`Fictional Namesake ${data.suffix}`,exact:true}).waitFor();
      }
      await page.goto(`${base}/admin/recycle-bin`,{waitUntil:"domcontentloaded"});
      const recycled = page.locator(`[data-recycle-id="${data.recycleStudent}"]`);
      await recycled.waitFor();
      if (!before) {
        assert.match(await recycled.innerText(),/回收学生档案|Fictional Recycled Student/);
        await page.locator(`[data-recycle-id="${data.removedContact}"]`).getByText(`${width===390?"历史删除学员":"Fictional Removed Student"} ${data.suffix}`,{exact:true}).waitFor();
      }
      await shot(page,"recycle-bin",width);
      if (!before) {
        const query=encodeURIComponent(width===390?"历史删除学员":"Fictional Removed Student");
        const related=await context.request.get(`${base}/api/search/related?types=STUDENT,CONTACT&q=${query}`);
        assert.equal(related.status(),200);
        assert.deepEqual((await related.json()).items,[]);
        const global=await context.request.get(`${base}/api/search/global?q=${query}`);
        assert.equal(global.status(),200);
        assert.doesNotMatch(await global.text(),new RegExp(`${data.removedStudent}|${data.removedContact}`));
        const denied=await context.request.get(`${base}/api/education?resource=studentDetail&id=${data.removedStudent}`);
        assert.equal(denied.status(),404);
        assert.equal((await context.request.get(`${base}/api/contacts/${data.removedContact}/consents`)).status(),404);
        for (const href of [`/students?focus=${data.removedStudent}`,`/people/${data.removedContact}`]) {
          await page.goto(`${base}${href}`,{waitUntil:"domcontentloaded"});
          await page.getByRole("heading",{name:msg["notFound.title"],exact:true}).waitFor();
        }
      }
      for(const [kind,href] of [["student",`/students?focus=${data.first}`],["contact",`/people/${data.activeContact}`]]) {
        await page.goto(`${base}${href}`,{waitUntil:"domcontentloaded"});
        const header=page.locator(".ux-record-header"), trigger=header.locator(".action-disclosure > summary");
        await trigger.click();
        const menu=header.getByRole("menu");
        await menu.waitFor();
        await shot(page,`${kind}-menu`,width);
        if (before) continue;
        const boxes=await menu.evaluate(el=>({width:document.documentElement.clientWidth,
          rect:el.getBoundingClientRect().toJSON(),items:[...el.querySelectorAll('[role="menuitem"]')].filter(i=>i.getClientRects().length).map(i=>i.getBoundingClientRect().toJSON())}));
        assert.ok(boxes.rect.left>=0&&boxes.rect.right<=boxes.width);
        assert.ok(boxes.items.length&&boxes.items.every(item=>item.height>=39&&Math.abs(item.width-boxes.items[0].width)<1));
        await page.keyboard.press("Home");
        assert.equal(await page.evaluate(()=>document.activeElement.getAttribute("role")),"menuitem");
        await page.keyboard.press("Escape");
        await menu.waitFor({state:"hidden"});
        assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
        await trigger.click();
        const remove = menu.getByRole("menuitem",{name:new RegExp(msg["repair.delete"])});
        await remove.click();
        await menu.waitFor({state:"hidden"});
        const drawer=page.getByRole("dialog",{name:msg["repair.delete"],exact:true});
        await drawer.waitFor();
        await page.waitForFunction(()=>document.querySelector('[role="dialog"][aria-busy="false"]')!==null);
        await page.keyboard.press("Escape");
        await drawer.waitFor({state:"hidden"});
        await trigger.click();
        await header.locator("h1").click();
        await menu.waitFor({state:"hidden"});
        if(width===390) {
          await trigger.click();
          await menu.getByRole("menuitem",{name:msg["crm.edit"],exact:true}).click();
          await page.getByRole("dialog").waitFor();
        }
      }
      if(!before&&width===390) {
        for(const [size,mobile] of [[679,true],[680,false]]) {
          await page.setViewportSize({width:size,height:900});
          await page.goto(`${base}/students?focus=${data.first}`,{waitUntil:"domcontentloaded"});
          await page.locator(".ux-record-header .action-disclosure summary").click();
          const menu=page.locator(".ux-record-header").getByRole("menu");
          await menu.waitFor();
          const edit=menu.getByRole("menuitem",{name:msg["crm.edit"],exact:true});
          await edit.waitFor({state:mobile?"visible":"hidden"});
          assert.equal(await edit.isVisible(),mobile);
        }
      }
    }));
    if (!before) {
      const {page,width,msg}=travelers[0];
      await page.goto(`${base}/people/${data.activeContact}`,{waitUntil:"domcontentloaded"});
      await page.locator(".ux-record-header .action-disclosure summary").click();
      await page.getByRole("menuitem",{name:new RegExp(msg["repair.delete"])}).click();
      const deletion=page.getByRole("dialog",{name:msg["repair.delete"],exact:true});
      await deletion.getByRole("button",{name:msg["repair.delete"],exact:true}).click();
      await page.waitForURL(url=>url.pathname==="/people");
      await page.goto(`${base}/admin/recycle-bin`,{waitUntil:"domcontentloaded"});
      const restored=page.locator(`[data-recycle-id="${data.activeContact}"]`);
      await restored.getByRole("button",{name:msg["recycle.restore"],exact:true}).click();
      await page.getByRole("dialog").getByRole("button",{name:msg["recycle.restore"],exact:true}).click();
      await page.getByRole("link",{name:msg["recovery.openRecord"],exact:true}).click();
      await page.waitForURL(url=>url.pathname===`/people/${data.activeContact}`);
      await page.getByRole("heading",{level:1,name:`Fictional Contact ${data.suffix}`,exact:true}).waitFor();
      await shot(page,"contact-restored",width);

      const reader=await account("CUSTOMER_SUCCESS_SPECIALIST","identity-view");
      await admin.query(`insert into public.record_collaborators(workspace_id,resource_type,resource_id,user_id,access_level,granted_by)
        select workspace_id,'CONTACT',person_id,$2,'READ',$3 from public.students where id=$1`,[data.first,reader.id,owner.id]);
      const limited=await browser.newContext({viewport:{width:390,height:900}});
      contexts.push(limited);
      await limited.addCookies(cookies(reader,base,"zh-CN"));
      const restrictedPage=await limited.newPage();
      restrictedPage.setDefaultTimeout(8_000);
      await restrictedPage.goto(`${base}/students?focus=${data.first}`,{waitUntil:"domcontentloaded"});
      await restrictedPage.locator(".ux-record-header .action-disclosure summary").click();
      const restrictedMenu=restrictedPage.getByRole("menu");
      await restrictedMenu.waitFor();
      assert.equal(await restrictedMenu.getByRole("menuitem").count(),1);
      await shot(restrictedPage,"read-only-menu",390);
    }
    console.log(`[QA] Student lifecycle ${before?"baseline":"candidate"}: 1366px English, 390px Chinese`);
  } finally {
    await Promise.all(contexts.map(context=>context.close()));
    try {
      if(accounts.length) {
        await admin.query("begin");
        try {
          await admin.query(`delete from public.progression_batch_items where batch_id in
            (select id from public.progression_batches where workspace_id=$1 and created_by=any($2::uuid[]))`,[ws,accounts]);
          await admin.query("delete from public.progression_batches where workspace_id=$1 and created_by=any($2::uuid[])",[ws,accounts]);
          await admin.query("delete from public.record_collaborators where workspace_id=$1 and granted_by=any($2::uuid[])",[ws,accounts]);
          await admin.query("delete from public.students where workspace_id=$1 and created_by=any($2::uuid[])",[ws,accounts]);
          await admin.query("delete from public.contacts where workspace_id=$1 and created_by=any($2::uuid[])",[ws,accounts]);
          await admin.query("delete from public.mutation_receipts where workspace_id=$1 and created_by=any($2::uuid[])",[ws,accounts]);
          await admin.query("update public.audit_events set actor_id=null where workspace_id=$1 and actor_id=any($2::uuid[])",[ws,accounts]);
          const deleted=await admin.query("delete from app_auth.accounts where id=any($1::uuid[])",[accounts]);
          assert.equal(deleted.rowCount,accounts.length);
          await admin.query("commit");
          report.identity.cleaned+=deleted.rowCount;
        } catch(error) {await admin.query("rollback");throw error;}
      }
    } finally {await admin.end();}
  }
};
