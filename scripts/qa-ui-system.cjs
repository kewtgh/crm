/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{build}=require("esbuild");
module.exports=async({browser,base,output,report,observe})=>{
  const context=await browser.newContext({locale:"zh-CN",bypassCSP:true});
  try {
    const page=await context.newPage(); observe(page); page.setDefaultTimeout(4000);
    const health=await page.goto(`${base}/api/health`); assert.ok(health?.ok()); assert.equal((await health.json()).version,report.evidence.appVersion);
    const snapshot={id:"00000000-0000-4000-8000-000000000001",nameZh:"测试学校与机构",nameEn:"Test institution",shortName:"测试机构",ownerName:"负责销售",profile:{city:"台北",email:"school@example.test",notes_markdown:"机构需求说明"},level:2,plan:null,entries:[],entryTotal:0,completed:0,contacts:[{id:"person",name_zh:"机构对接人",owner_name:"负责销售",communication_level:2}],contracts:[],opportunities:[],students:[],products:[],limited:false,canManage:true};
    await page.route("**/api/customer-operations**",route=>{const subject=new URL(route.request().url()).searchParams.get("subject");return route.fulfill({json:{...snapshot,subject,nameZh:subject==="HOUSEHOLD"?"测试家庭":subject==="CONTACT"?"测试客户":snapshot.nameZh,contacts:subject==="CONTACT"?[]:snapshot.contacts,students:subject==="HOUSEHOLD"?[{id:"child",name_zh:"家庭孩子"}]:[]}});});
    const bundle=await build({entryPoints:["tests/fixtures/ui-system-qa.tsx"],bundle:true,write:false,format:"iife",platform:"browser",jsx:"automatic",target:"chrome145",alias:{"next/navigation":path.resolve("tests/fixtures/qa-navigation.ts"),"next/link":path.resolve("tests/fixtures/qa-link.tsx")},define:{"process.env.NODE_ENV":'"production"'},logLevel:"silent"});
    await page.setContent('<html lang="zh-CN"><head><title>UI system QA</title></head><body><div id="root"></div></body></html>');
    for(const file of fs.readdirSync("dist/client/_next/static",{recursive:true}).filter(file=>file.endsWith(".css")))await page.addStyleTag({url:`${base}/_next/static/${file.replaceAll("\\","/")}`});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    for(const viewport of [{width:1440,height:1000},{width:768,height:1024},{width:375,height:812}]){
      await page.setViewportSize(viewport); await page.getByRole("button",{name:"ORGANIZATION",exact:true}).click();
      const panel=page.locator(".customer-operations-panel");
      await panel.getByRole("tab",{name:"机构联系人",exact:true}).click(); await panel.getByRole("link",{name:"机构对接人",exact:true}).waitFor();
      assert.equal(await panel.getByText("孩子与学生",{exact:true}).count(),0); assert.equal(await panel.getByText("家庭成员与孩子",{exact:true}).count(),0);
      await panel.getByRole("tab",{name:"机构联系人",exact:true}).press("Home"); assert.equal(await panel.getByRole("tab",{name:"信息概况",exact:true}).getAttribute("aria-selected"),"true");
      await panel.getByRole("tab",{name:"信息概况",exact:true}).press("ArrowRight"); assert.equal(await panel.getByRole("tab",{name:"跟进与目标",exact:true}).getAttribute("aria-selected"),"true");
      await page.getByRole("button",{name:"HOUSEHOLD",exact:true}).click(); await panel.getByRole("tab",{name:"家庭成员与孩子",exact:true}).click(); await panel.getByRole("link",{name:"家庭孩子",exact:true}).waitFor();
      await page.getByRole("button",{name:"CONTACT",exact:true}).click();
      await panel.getByRole("tab",{name:"权限与通信",exact:true}).click();
      await panel.getByRole("tabpanel").getByText("通信授权内容",{exact:true}).waitFor();
      assert.equal(await panel.getByRole("tab",{name:"机构联系人",exact:true}).count(),0);
      const actions=page.locator(".product-row-actions"), remove=actions.getByRole("menuitem",{name:"删除",exact:true});
      assert.equal(await remove.count(),0);
      await actions.locator("summary").click(); await remove.waitFor(); await actions.locator("summary").press("Escape"); assert.equal(await remove.count(),0);
      await actions.locator("summary").click(); await page.getByRole("heading",{name:"产品与服务",exact:true}).click(); assert.equal(await remove.count(),0);
      const boxes=await actions.locator(":scope > button, :scope > details > summary").evaluateAll(elements=>elements.map(e=>({top:e.getBoundingClientRect().top,bottom:e.getBoundingClientRect().bottom}))); assert.ok(Math.max(...boxes.map(b=>b.top))<Math.min(...boxes.map(b=>b.bottom)),`all row actions on the same line: ${JSON.stringify(boxes)}`);
      await actions.getByRole("button",{name:"详情",exact:true}).click(); const dialog=page.getByRole("dialog"); await dialog.getByRole("tab",{name:"价格与计费",exact:true}).click();
      assert.ok((await dialog.textContent()).includes("12,345.67")); assert.ok((await dialog.textContent()).includes("1,800.25"));
      await dialog.getByRole("tab",{name:"购买客户",exact:true}).click(); await dialog.getByText("LUM-001",{exact:false}).waitFor();
      await page.screenshot({path:path.join(output,`product-detail-${viewport.width}.png`),fullPage:true});
      const overflow=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll("body *")].filter(e=>e.getBoundingClientRect().right>innerWidth+1&&e.getClientRects().length).slice(0,12).map(e=>({tag:e.tagName,class:e.className,right:e.getBoundingClientRect().right}))}));
      assert.ok(overflow.scroll<=viewport.width+1,`no document overflow: ${JSON.stringify(overflow)}`);
      await page.keyboard.press("Escape"); await dialog.waitFor({state:"hidden"});
      await page.screenshot({path:path.join(output,`ui-system-${viewport.width}.png`),fullPage:true});
      assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue("--brand").trim()),"#176b79");
      await actions.locator("summary").click(); await remove.click(); await page.getByRole("alertdialog").waitFor(); await page.getByRole("button",{name:"取消",exact:true}).click();
      assert.equal(await page.locator(".product-list-row").count(),1,"cancel deletion preserves product");
      report.pages.push({label:`ui-system-${viewport.width}`,route:"isolated-ui-system-fixture",viewport,checks:["subject-boundaries","keyboard-tabs","hidden-delete","same-line-actions","cancel-delete","currency-prices","detail-modal","calm-theme","no-overflow"],boundary:"Actual components and production CSS, mocked customer API. No production data changes."});
    }
  } catch(error) { report.errors.push({kind:"ui-system",message:error.message}); throw error; } finally { await context.close(); }
};

const viewports = [
  { width: 1920, height: 1080 }, { width: 1440, height: 900 }, { width: 1366, height: 768 },
  { width: 768, height: 1024 }, { width: 390, height: 844 },
];
const examples = [["dashboard", "/dashboard"], ["action-center", "/action-center?priority=high&context=ui-qa"], ["students", "/students"]];
const realBoundary = "Production build, HTTP application and disposable local PostgreSQL with synthetic sessions";

async function openRoute(page, base, route) {
  const response = await page.goto(base + route, { waitUntil: "domcontentloaded" });
  assert.ok(response?.ok(), route + " failed with HTTP " + response?.status());
  assert.equal(page.url(), base + route);
  await page.locator("#main-content h1").first().waitFor();
}

async function openDaily(page) {
  if (!await page.locator(".ux-dashboard-work").count()) await page.locator(".ux-dashboard-mode button").first().click();
  await page.locator(".ux-dashboard-work").waitFor();
}

async function setSize(page, viewport) {
  await page.setViewportSize(viewport);
  await page.waitForFunction(({ width, height }) => innerWidth === width && innerHeight === height, viewport);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function headingGeometry(page, expectedIcon) {
  const measurements = await page.evaluate(() => {
    const main = document.querySelector("#main-content");
    const heading = main.querySelector("h1");
    const header = heading.closest(".page-heading-row,.ux-record-header,.data-state");
    const pixels = element => element?.getBoundingClientRect().toJSON();
    const titleRect = pixels(heading);
    const actionsRect = pixels(header?.querySelector(".page-header-actions"));
    function luminance(color) {
      return color.match(/[\d.]+/g).slice(0, 3).reduce((sum, channel, index) => {
        const value = Number(channel) / 255;
        return sum + [.2126, .7152, .0722][index] * (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
      }, 0);
    }
    const contrast = (foreground, background) => {
      const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
      return (values[0] + .05) / (values[1] + .05);
    };
    const style = getComputedStyle(heading);
    const background = header && getComputedStyle(header).backgroundColor;
    const description = header?.querySelector(".page-header-description");
    return {
      count: main.querySelectorAll("h1").length, title: heading.textContent.trim(),
      fontSize: parseFloat(style.fontSize), fontWeight: parseInt(style.fontWeight, 10),
      container: header?.className, icon: header?.querySelector(".workspace-heading-icon [data-icon]")?.dataset.icon,
      titleContrast: background ? contrast(style.color, background) : null,
      descriptionContrast: description ? contrast(getComputedStyle(description).color, background) : null,
      actionOverlap: actionsRect && titleRect.left < actionsRect.right - 1 && actionsRect.left < titleRect.right - 1
        && titleRect.top < actionsRect.bottom - 1 && actionsRect.top < titleRect.bottom - 1,
      width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    };
  });
  const context = page.url() + " " + JSON.stringify(measurements);
  assert.equal(measurements.count, 1, context);
  assert.ok(measurements.title.length > 0 && measurements.container?.includes("surface"), context);
  assert.ok(measurements.scrollWidth <= measurements.width + 1, context);
  assert.ok(!measurements.actionOverlap, context);
  assert.ok(measurements.titleContrast >= 4.5, context);
  if (measurements.descriptionContrast !== null) assert.ok(measurements.descriptionContrast >= 4.5, context);
  if (expectedIcon) {
    assert.equal(measurements.icon, expectedIcon, context);
    assert.ok(measurements.fontSize >= 26 && measurements.fontSize <= 28 && measurements.fontWeight >= 650, context);
  }
  return measurements;
}

async function exampleGeometry(page, area, width) {
  if (area === "dashboard") {
    const { left, right } = await page.locator(".ux-dashboard-work").evaluate(node => ({
      left: node.querySelector(".task-focus-card")?.getBoundingClientRect().toJSON(),
      right: node.querySelector(".ux-attention-panel")?.getBoundingClientRect().toJSON(),
    }));
    assert.ok(left && right);
    if (width >= 1366) {
      assert.ok(Math.abs(left.y - right.y) <= 1 && Math.abs(left.height - right.height) <= 1, JSON.stringify({ width, left, right }));
    } else assert.ok(right.y >= left.y + left.height - 1, JSON.stringify({ width, left, right }));
    await page.locator('.ux-attention-panel a[href="/action-center"]').waitFor();
    await page.locator('.page-header-actions a[href="/calendar"]').waitFor();
    return { left, right };
  }
  if (area === "action-center") {
    const toolbar = page.locator(".action-review-controls");
    const { select, clear, count, layout } = await toolbar.evaluate(node => {
      const box = selector => node.querySelector(selector)?.getBoundingClientRect().toJSON();
      return {
        select: box("select"), clear: box("button"), count: box('[role="status"]'),
        layout: { width: innerWidth, cssHeight: getComputedStyle(node).getPropertyValue("--control-height") },
      };
    });
    assert.ok(select && clear && count);
    const center = box => box.y + box.height / 2;
    const height = width <= 760 ? 44 : 40;
    assert.ok(Math.abs(select.height - height) <= 1 && Math.abs(clear.height - height) <= 1, JSON.stringify({ select, clear, height, layout }));
    if (width >= 768) assert.ok(Math.abs(select.y - clear.y) <= 1 && Math.abs(center(select) - center(count)) <= 1, JSON.stringify({ width, select, clear, count }));
    else assert.ok(clear.y >= select.y + select.height - 1);
    return { select, clear, count };
  }
  const add = await page.locator(".page-header-actions .primary-button").boundingBox();
  assert.ok(add && add.height >= (width <= 760 ? 44 : 40));
  assert.equal(await page.locator(".ux-record-header").count(), 0);
  return { addHeight: add.height };
}

module.exports.routes = async ({ browser, base, output, report, observe, mode, identity, query, workspace }) => {
  const { require: loadTs } = require("tsx/cjs/api");
  const { visibleDestinations } = loadTs("../lib/navigation-destinations.ts", __filename);
  const { destinationIcon } = loadTs("../lib/workspace-visuals.ts", __filename);
  const capture = async (page, label, details = {}, screenshot = true) => {
    if (screenshot) await page.screenshot({ path: path.join(output, label + ".png"), fullPage: true, animations: "disabled" });
    report.pages.push({ label, route: page.url().slice(base.length), viewport: page.viewportSize(), boundary: realBoundary, ...details });
  };
  const withUser = async (role, locale, run) => {
    const user = await identity(role, "ui-" + mode.slice(0, 5));
    await query("insert into public.user_preferences(user_id,workspace_id,locale) values($1,$2,$3) on conflict (user_id) do update set locale=excluded.locale", [user.id, workspace, locale]);
    const context = await browser.newContext({ viewport: viewports[1], locale, reducedMotion: "reduce" });
    try {
      await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
      await context.addCookies([
        { name: "crm_session", value: user.token.access_token, url: base, httpOnly: true, sameSite: "Lax" },
        { name: "crm_csrf", value: user.token.csrf_token, url: base, sameSite: "Lax" },
        { name: "lumina-locale", value: locale, url: base, sameSite: "Lax" },
      ]);
      const page = await context.newPage();
      page.setDefaultTimeout(4000);
      observe(page);
      await run(page, user);
    } finally { await context.close(); }
  };

  if (mode === "before" || mode === "examples") {
    for (const locale of mode === "before" ? ["zh-CN"] : ["zh-CN", "en"]) {
      await withUser("SUPER_ADMIN", locale, async page => {
        for (const [area, route] of examples) {
          process.stdout.write("[QA] UI " + mode + " " + locale + " " + route + "\n");
          await openRoute(page, base, mode === "before" ? route.split("&")[0] : route);
          if (area === "dashboard") await openDaily(page);
          if (mode === "before") { await capture(page, area); continue; }
          assert.equal(await page.locator("html").getAttribute("lang"), locale);
          for (const viewport of viewports) {
            await setSize(page, viewport);
            const heading = await headingGeometry(page, destinationIcon(area));
            const geometry = await exampleGeometry(page, area, viewport.width);
            await capture(page, area + "-" + locale + "-" + viewport.width, { locale, heading, geometry }, [1440, 390].includes(viewport.width));
          }
          if (area === "action-center") {
            const toolbar = page.locator(".action-review-controls");
            await toolbar.locator("select").selectOption("urgent");
            await page.waitForURL(url => url.searchParams.get("priority") === "urgent");
            await page.reload({ waitUntil: "domcontentloaded" });
            assert.equal(await toolbar.locator("select").inputValue(), "urgent");
            await toolbar.getByRole("button").click();
            await page.waitForURL(url => url.search === "?context=ui-qa");
            assert.equal(await toolbar.locator("select").inputValue(), "all");
          }
          if (area === "students") {
            const add = page.locator(".page-header-actions .primary-button");
            await page.keyboard.press("Tab");
            await add.focus();
            const focus = await add.evaluate(node => getComputedStyle(node).outlineStyle);
            assert.notEqual(focus, "none");
            await add.press("Enter");
            await page.getByRole("dialog").waitFor();
            await page.keyboard.press("Escape");
            await page.getByRole("dialog").waitFor({ state: "hidden" });
            await page.waitForFunction(() => document.activeElement?.matches(".page-header-actions .primary-button"));
            let releaseSearch;
            const searchGate = new Promise(resolve => { releaseSearch = resolve; });
            await page.route("**/api/education?*", async request => {
              if (new URL(request.request().url()).searchParams.get("resource") === "students") await searchGate;
              await request.continue();
            });
            await page.locator(".search-filter-query input").fill("Synthetic search with no possible match");
            try {
              await page.locator(".search-filter-query input").press("Enter");
              await page.locator(".surface[aria-busy=true] .empty-state-title").waitFor();
            } finally { releaseSearch(); }
            await page.getByText(locale === "en" ? "No students match the current filters." : "没有符合当前筛选条件的学生。", { exact: true }).waitFor();
          }
        }
      });
    }
    return;
  }

  if (mode === "destinations") {
    const spaces = new Set((process.env.QA_UI_SYSTEM_SPACES || "work,relationships,students,commercial,management,governance,admin,account").split(","));
    const administrator = visibleDestinations("SUPER_ADMIN");
    const known = new Set(administrator.map(destination => destination.id));
    const personal = visibleDestinations("OPERATIONS_SPECIALIST").filter(destination => !known.has(destination.id));
    const alternateViews = [
      ["messages", "work", "/messages?tab=templates"], ["messages", "work", "/messages?tab=bulk"],
      ["messages", "work", "/messages?tab=portal"], ["messages", "work", "/notifications"],
      ["assistance", "governance", "/automation"], ["performance", "management", "/sales/allocation"],
    ].map(([id, space, href]) => ({ id, space, href }));
    const locale = process.env.QA_UI_SYSTEM_LOCALE || "zh-CN";
    const representatives = new Set(["calendar", "messages", "organizations", "contacts", "products", "finance", "executive", "quality", "imports", "admin", "settings"]);
    for (const [role, destinations] of [["SUPER_ADMIN", [...administrator, ...alternateViews]], ["OPERATIONS_SPECIALIST", personal]]) {
      const routes = destinations.filter(destination => spaces.has(destination.space));
      if (!routes.length) continue;
      await withUser(role, locale, async page => {
        for (const destination of routes) {
          process.stdout.write("[QA] UI destination " + destination.href + "\n");
          const label = destination.href.slice(1).replace(/[^a-z0-9-]+/gi, "-");
          try {
            await setSize(page, viewports[1]);
            await openRoute(page, base, destination.href);
            if (destination.id === "dashboard") await openDaily(page);
            const heading = await headingGeometry(page, destinationIcon(destination.id));
            await capture(page, label + "-" + locale + "-1440", { id: destination.id, locale, role, heading }, representatives.has(destination.id));
            if (representatives.has(destination.id)) {
              await setSize(page, viewports[4]);
              if (destination.id === "finance") {
                const toolbar = await page.locator(".finance-filter-panel").evaluate(form => {
                  const actions = form.querySelector(".drawer-actions");
                  return {
                    position: getComputedStyle(actions).position,
                    start: actions.getBoundingClientRect().top,
                    lastField: form.querySelector(".form-grid").getBoundingClientRect().bottom,
                  };
                });
                assert.equal(toolbar.position, "static");
                assert.ok(toolbar.start >= toolbar.lastField, JSON.stringify(toolbar));
              }
              await capture(page, label + "-" + locale + "-390", { id: destination.id, locale, role, heading: await headingGeometry(page, destinationIcon(destination.id)) });
            }
          } catch (error) {
            report.errors.push({ kind: "destination", route: destination.href, message: error.message });
            await page.screenshot({ path: path.join(output, "issue-" + label + ".png"), animations: "disabled" });
          }
        }
      });
    }
    return;
  }

  assert.equal(mode, "records");
  await withUser("SUPER_ADMIN", "zh-CN", async (page, user) => {
    try {
      await query("insert into public.crm_tasks(workspace_id,title_zh,title_en,priority,owner_id,created_by,due_at) values($1,'验收用虚构任务','Synthetic QA task','HIGH',$2,$2,now()-interval '1 hour')", [workspace, user.id]);
      await query("insert into public.user_notifications(workspace_id,user_id,kind,title_key,body_key) values($1,$2,'TASK','dashboard.unreadNotifications','dashboard.trustedMetricsHelp')", [workspace, user.id]);
      const contact = (await query("insert into public.contacts(workspace_id,name_zh,name_en,contact_type,created_by) values($1,'验收用虚构学生','Synthetic QA student','STUDENT',$2) returning id", [workspace, user.id])).rows[0].id;
      const student = (await query("insert into public.students(workspace_id,person_id,current_grade,academic_year,created_by) values($1,$2,'G10','2026-2027',$3) returning id", [workspace, contact, user.id])).rows[0].id;
      const organization = (await query("insert into public.organizations(workspace_id,name_zh,name_en,owner_id,created_by) values($1,'验收用虚构机构','Synthetic QA institution',$2,$2) returning id", [workspace, user.id])).rows[0].id;
      await query("insert into public.contracts(workspace_id,contract_number,organization_id,start_date,end_date,currency,contract_value,status,owner_id,created_by) values($1,'UI-QA-CONTRACT',$2,current_date,current_date+30,'USD',125.45,'ACTIVE',$3,$3)", [workspace, organization, user.id]);
      await openRoute(page, base, "/dashboard");
      await openDaily(page);
      await page.getByText("验收用虚构任务", { exact: true }).waitFor();
      await page.locator('.ux-attention-panel article a[href="/notifications"]').waitFor();
      await capture(page, "dashboard-populated", { heading: await headingGeometry(page, "dashboard") });
      await openRoute(page, base, "/students?focus=" + student);
      await page.locator(".ux-record-header .ux-record-avatar .lucide-graduation-cap").waitFor();
      assert.equal(await page.locator(".ux-record-header h1").textContent(), "验收用虚构学生");
      const tab = page.locator('#main-content [role="tab"]').first();
      await tab.focus(); await tab.press("ArrowRight");
      assert.equal(await tab.getAttribute("aria-selected"), "false");
      for (const viewport of [viewports[1], viewports[4]]) {
        await setSize(page, viewport);
        await capture(page, "student-detail-" + viewport.width, { heading: await headingGeometry(page) });
      }
      await setSize(page, viewports[1]);
      for (const [route, table] of [["/schools", ".data-table"], ["/contracts", ".contract-table"]]) {
        await openRoute(page, base, route);
        const number = page.locator(table + " td.numeric-cell").first();
        await number.waitFor();
        for (const cell of [page.locator(table + " th.numeric-cell").first(), number]) {
          const style = await cell.evaluate(node => {
            const css = getComputedStyle(node);
            return { align: css.textAlign, numbers: css.fontVariantNumeric };
          });
          assert.equal(style.align, "end");
          assert.equal(style.numbers, "tabular-nums");
        }
        await capture(page, route.slice(1) + "-numeric-column", { checked: "The real table header and record align numeric content to the end" });
      }
    } finally {
      await query("delete from public.contracts where created_by=$1", [user.id]);
      await query("delete from public.organizations where created_by=$1", [user.id]);
      await query("delete from public.students where created_by=$1", [user.id]);
      await query("delete from public.contacts where created_by=$1", [user.id]);
      await query("delete from public.user_notifications where user_id=$1", [user.id]);
      await query("delete from public.reminders where recipient_id=$1 and workspace_id=$2", [user.id, workspace]);
      await query("delete from public.crm_tasks where created_by=$1", [user.id]);
    }
  });
  await withUser("OPERATIONS_SPECIALIST", "en", async page => {
    await openRoute(page, base, "/dashboard");
    await openDaily(page);
    await page.getByText("Your role has no access to these operational signals.", { exact: true }).waitFor();
    await capture(page, "dashboard-restricted", { heading: await headingGeometry(page, "dashboard") });
  });
  await withUser("CUSTOMER_SUCCESS_SPECIALIST", "en", async page => {
    await openRoute(page, base, "/students");
    assert.equal(await page.locator(".page-header-actions .primary-button").count(), 0);
    await capture(page, "students-read-only", { heading: await headingGeometry(page, "student") });
  });
};
