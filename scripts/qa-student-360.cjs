/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { Client } = require("pg");

module.exports = async function verifyStudent360({ browser, base, output, report, createIdentity }) {
  const database = new URL(process.env.DATABASE_ADMIN_URL);
  assert.equal(database.hostname, "127.0.0.1");
  assert.match(database.pathname, /^\/lumina_student_progress_qa(?:_final)?$/);
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
  const client = new Client({ connectionString: database.href });
  const workspace = process.env.CRM_WORKSPACE_ID;
  const owner = await createIdentity("SUPER_ADMIN", "student-360");
  const accounts = [owner.id];
  const key = randomUUID().slice(0, 8);
  const scalar = async (query, values) => (await client.query(query, values)).rows[0].id;
  const contexts = [];
  let contact, student, program;
  await client.connect();
  try {
    await client.query("insert into public.user_preferences(user_id,workspace_id,locale) values($1,$2,'en') on conflict(user_id) do update set locale=excluded.locale", [owner.id, workspace]);
    contact = await scalar(`insert into public.contacts(workspace_id,owner_id,created_by,name_en,name_zh)
      values($1,$2,$2,$3,$4) returning id`, [workspace, owner.id, `Fictional Journey ${key}`, `合成学业轨迹 ${key}`]);
    student = await scalar(`insert into public.students(workspace_id,person_id,owner_id,created_by,current_grade,academic_year)
      values($1,$2,$3,$3,'G11','2040-2041') returning id`, [workspace, contact, owner.id]);
    const { seedProgressProgram } = await import("./test-student-progress-postgres.mjs");
    program = await seedProgressProgram(client, workspace, owner.id, student, key);
    const application = await scalar(`insert into public.student_applications(workspace_id,enrollment_id,target_organization_id,
      external_application_id,status,submitted_at,decision_at,decision,owner_id,updated_at)
      values($1,$2,$3,'QA-DESTINATION-OLDER','DECIDED','2024-01-02T00:00:00Z','2024-02-02T00:00:00Z','ADMITTED',$4,'2024-02-02T00:00:00Z') returning id`,
    [workspace, program.enrollment, program.target, owner.id]);
    await client.query(`insert into public.student_applications(workspace_id,enrollment_id,target_organization_id,external_application_id,status,owner_id,updated_at)
      select $1,$2,$3,'QA-PARALLEL-'||n,'DRAFT',$4,'2024-03-02T00:00:00Z' from generate_series(1,50) n`,
    [workspace, program.enrollment, program.origin, owner.id]);

    const contextFor = async (locale, width, identity = owner) => {
      const context = await browser.newContext({ locale, viewport: { width, height: 900 } });
      contexts.push(context);
      await context.addCookies([
        { name: "crm_session", value: identity.token.access_token, url: base, httpOnly: true },
        { name: "crm_csrf", value: identity.token.csrf_token, url: base },
        { name: "lumina-locale", value: locale, url: base },
      ]);
      return context;
    };
    const context = await contextFor("en", 1366);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const studentPath = `/students?focus=${student}`;
    const api = async (route, ctx = context) => {
      const result = await ctx.request.get(base + route);
      assert.equal(result.status(), 200, `${route.split("?")[0]} returned ${(await result.json()).code ?? result.status()}`);
      return result.json();
    };
    if (process.env.QA_STUDENT_360_BASELINE === "1") {
      await page.goto(base + studentPath, { waitUntil: "domcontentloaded" });
      await page.locator('[data-testid="student-journey"]').waitFor();
      const overview = "baseline-student-overview.png";
      await page.screenshot({ path: path.join(output, overview), animations: "disabled" });
      assert.equal(await page.getByRole("heading", { name: "Progress tracking", exact: true }).count(), 0);
      await page.goto(base + studentPath + "&view=tracking", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Track school entry" }).click();
      const drawer = page.getByRole("dialog");
      await drawer.getByRole("combobox", { name: "Program enrollment", exact: true }).selectOption(program.enrollment);
      const applications = drawer.getByRole("combobox", { name: "School application", exact: true });
      await applications.locator('option').filter({ hasText: 'QA-PARALLEL-1' }).first().waitFor({ state: 'attached' });
      const first = await api(`/api/applications?studentId=${student}&enrollmentId=${program.enrollment}&pageSize=50`);
      const second = await api(`/api/applications?studentId=${student}&enrollmentId=${program.enrollment}&pageSize=50&page=2`);
      assert.equal(first.total, 51);
      assert.equal(second.items[0].id, application);
      assert.equal(await applications.locator(`option[value="${application}"]`).count(), 0);
      report.pages.push({ label: "baseline-first-page-application-gap", screenshot: overview, route: "/students", authorizedApplications: 51, visibleInForm: 50 });
      console.log("[QA] Baseline: 51 authorized applications; existing form renders only the first 50 and the overview has no tracking section.");
      return;
    }
    const pendingApplication = await scalar(`insert into public.student_applications(workspace_id,enrollment_id,target_organization_id,
      external_application_id,status,owner_id,deadline_on) values($1,$2,$3,'QA-PENDING-DEADLINE','PREPARING',$4,'2040-10-02') returning id`,
    [workspace, program.enrollment, program.origin, owner.id]);
    await client.query(`insert into public.student_academic_records(workspace_id,student_id,school_id,curriculum,grade,academic_year,valid_from,status,created_by)
      values($1,$2,$3,'Fictional International','G11','2026-2027','2026-09-01','CURRENT',$4),
            ($1,$2,$5,'Fictional Future','G12','2040-2041','2040-09-01','PLANNED',$4)`,
    [workspace, student, program.origin, owner.id, program.target]);
    const readTimeline = () => api(`/api/education?resource=studentTimeline&id=${student}`);
    const readWork = () => api(`/api/education?resource=studentFollowups&id=${student}`);
    assert.ok(!(await readTimeline()).items.some(item => item.event_kind === "ENTRY_CONFIRMED"));
    assert.ok((await readTimeline()).items.some(item => item.source_id === application && item.event_kind === "APPLICATION_DECIDED"));
    assert.ok((await readWork()).items.some(item => item.source_id === pendingApplication && item.due_on === "2040-10-02"));
    const openOverview = () => page.goto(base + studentPath, { waitUntil: "domcontentloaded" });
    const timeline = page.getByRole("region", { name: "Education and service timeline" });
    await openOverview();
    await page.getByRole("region", { name: "Current academic placement" }).getByText("Fictional International · G11 · 2026-2027").waitFor();
    assert.equal(await page.getByText(/Fictional Future/).count(), 0);
    const work = page.getByRole("region", { name: "Follow-up work" });
    assert.equal(await work.getByRole("link", { name: "School application deadline" }).getAttribute("href"), `/applications?focus=${pendingApplication}`);
    await work.getByRole("link", { name: "Progress tracking" }).click();
    await page.waitForURL(url => url.searchParams.get("view") === "tracking");
    const progress = page.getByRole("region", { name: "Progress tracking" });
    await progress.getByRole("button", { name: "Track school entry" }).click();
    const drawer = page.getByRole("dialog");
    await drawer.getByRole("button", { name: "Program enrollment", exact: true }).click();
    await drawer.getByRole("option").filter({ hasText: `Synthetic Foundation ${key}` }).click();
    const applicationPicker = drawer.locator(".student-progress-picker").filter({ has: page.getByRole("button", { name: "School application", exact: true }) });
    const applicationTrigger = applicationPicker.getByRole("button", { name: "School application", exact: true });
    await applicationTrigger.click();
    const search = applicationPicker.getByRole("combobox", { name: "School application", exact: true });
    assert.equal(await applicationPicker.getByRole("option").filter({ hasText: "QA-DESTINATION-OLDER" }).count(), 0);
    await applicationPicker.getByRole("button", { name: "Next page" }).click();
    await applicationPicker.getByText("Page 2", { exact: true }).waitFor();
    await applicationPicker.getByRole("button", { name: "Next page" }).click();
    await applicationPicker.getByRole("option").filter({ hasText: "QA-DESTINATION-OLDER" }).waitFor();
    await search.focus();
    const matchingSearch = page.waitForResponse(result => {
      const url = new URL(result.url());
      return url.pathname === "/api/student-progress" && url.searchParams.get("optionKind") === "APPLICATION"
        && url.searchParams.get("query") === "QA-DESTINATION-OLDER";
    });
    await search.fill("QA-DESTINATION-OLDER");
    const found = await matchingSearch;
    assert.equal(found.status(), 200);
    assert.equal((await found.json()).items[0].id, application);
    const target = applicationPicker.getByRole("option").filter({ hasText: "QA-DESTINATION-OLDER" });
    await target.waitFor();
    await page.waitForFunction(() => {
      const active = document.activeElement;
      return active?.getAttribute("role") === "combobox"
        && document.getElementById(active.getAttribute("aria-controls"))?.querySelectorAll('[role="option"]').length === 1;
    });
    await search.press("Enter");
    await search.waitFor({ state: "hidden" });
    assert.ok(await applicationTrigger.evaluate(element => element === document.activeElement));
    await drawer.getByRole("combobox", { name: "Status", exact: true }).selectOption("CONFIRMED");
    await drawer.getByLabel("Actual entry", { exact: true }).fill("2024-03-01");
    await drawer.getByLabel("Confirm actual entry").check();
    await drawer.getByLabel("Confirmation reference", { exact: true }).fill("QA-ENTRY-" + key);
    const response = page.waitForResponse(result => result.url() === base + "/api/student-progress" && result.request().method() === "POST");
    await drawer.getByRole("button", { name: "Save", exact: true }).click();
    const saved = await response;
    assert.equal(saved.status(), 200, JSON.stringify(await saved.json()));
    await drawer.waitFor({ state: "hidden" });
    const { item: receipt } = await saved.json();
    const persisted = await api(`/api/student-progress?studentId=${student}&recordId=${receipt.id}`);
    assert.equal(persisted.items[0].application_id, application);
    assert.equal(persisted.items[0].actual_on, "2024-03-01");
    assert.ok((await readTimeline()).items.some(item => item.source_id === receipt.id && item.event_kind === "ENTRY_CONFIRMED" && item.event_on === "2024-03-01"));

    await openOverview();
    const entry = timeline.getByRole("link", { name: "Actual school entry confirmed" });
    await entry.waitFor();
    const screenshot = "candidate-student-360-en-1366.png";
    await page.screenshot({ path: path.join(output, screenshot), animations: "disabled" });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await entry.click();
    await page.waitForURL(url => url.searchParams.get("trackingId") === receipt.id);
    await progress.getByTestId("tracking-actual-entry").waitFor();
    assert.equal(await progress.getByTestId("tracking-actual-entry").count(), 1);
    report.pages.push({ label: "student-360-actual-entry", screenshot, route: "/students", viewport: { width: 1366, height: 900 }, realWrite: true, readBack: true });
    console.log("[QA] Student 360: selected an application past the first page and confirmed the actual entry.");

    await page.getByRole("tab", { name: "Academic", exact: true }).click();
    const placements = page.getByRole("region", { name: "Academic timeline" });
    const firstPlacement = (await api(`/api/education?resource=studentDetail&id=${student}`)).item.academicRecords.find(item => item.status === "CURRENT");
    assert.equal(firstPlacement.validFrom, "2026-09-01");
    await placements.locator(`#academic-${firstPlacement.id}`).getByRole("button", { name: "Edit", exact: true }).click();
    const placementDrawer = page.getByRole("dialog");
    await placementDrawer.getByRole("combobox", { name: "Status", exact: true }).selectOption("ON_LEAVE");
    await placementDrawer.getByLabel("Placement end date", { exact: true }).fill("2026-10-15");
    await placementDrawer.getByLabel("Change reference").fill("QA-PLACEMENT-LEAVE");
    const savePlacement = async () => {
      const invalid = await placementDrawer.locator("form").evaluate(form => Array.from(form.elements)
        .filter(control => control.willValidate && !control.validity.valid).map(control => `${control.name}: ${control.validationMessage}`));
      assert.deepEqual(invalid, []);
      const posted = page.waitForResponse(value => value.url() === base + "/api/education" && value.request().method() === "POST", { timeout: 8000 });
      await placementDrawer.getByRole("button", { name: "Save", exact: true }).click();
      const outcome = await posted;
      const body = await outcome.json();
      assert.equal(outcome.status(), 200, body.code);
      await placementDrawer.waitFor({ state: "hidden" });
      return body.item.id;
    };
    assert.equal(await savePlacement(), firstPlacement.id);
    console.log("[QA] Academic placement: leave and change reference saved through the versioned command.");
    await placements.getByRole("button", { name: "Add academic record" }).click();
    await placementDrawer.getByRole("button", { name: "School (optional)", exact: true }).click();
    await placementDrawer.getByRole("combobox", { name: "School (optional)", exact: true }).fill(key);
    await placementDrawer.getByRole("option", { name: `Fictional Foundation Academy ${key}`, exact: true }).click();
    await placementDrawer.getByLabel("Curriculum", { exact: true }).fill("Fictional Resumption");
    await placementDrawer.getByLabel("Valid from", { exact: true }).fill("2026-11-01");
    const resumedId = await savePlacement();
    await page.reload({ waitUntil: "domcontentloaded" });
    await placements.locator(`#academic-${resumedId}`).getByText(/Fictional Resumption/).waitFor();
    await placements.locator(`#academic-${firstPlacement.id}`).getByText("On leave", { exact: true }).waitFor();
    const readBack = (await api(`/api/education?resource=studentDetail&id=${student}`)).item.academicRecords;
    assert.equal(readBack.find(item => item.id === firstPlacement.id).validTo, "2026-10-15");
    assert.equal(readBack.find(item => item.id === resumedId).schoolId, program.origin);
    assert.ok((await readTimeline()).items.some(item => item.source_id === firstPlacement.id && item.event_kind === "PLACEMENT_ENDED" && item.event_on === "2026-10-15"));
    const placementShot = "candidate-academic-leave-and-resumption-1366.png";
    await placements.screenshot({ path: path.join(output, placementShot), animations: "disabled" });
    report.pages.push({ label: "student-academic-leave-and-resumption", screenshot: placementShot, route: "/students", viewport: { width: 1366, height: 900 }, realWrite: true, readBack: true });

    const viewer = await createIdentity("CUSTOMER_SUCCESS_SPECIALIST", "student-360-viewer");
    accounts.push(viewer.id);
    const mobile = await contextFor("zh-CN", 390, viewer);
    const privateResult = await mobile.request.get(`${base}/api/education?resource=studentTimeline&id=${student}`);
    assert.equal(privateResult.status(), 404);
    await client.query(`insert into public.record_collaborators(workspace_id,resource_type,resource_id,user_id,access_level,granted_by)
      values($1,'CONTACT',$2,$3,'READ',$4)`, [workspace, contact, viewer.id, owner.id]);
    // Sharing the Contact grants the Student profile but preserves underlying record ownership.
    const limited = await api(`/api/education?resource=studentTimeline&id=${student}`, mobile);
    assert.ok(!limited.items.some(item => item.source_id === receipt.id));
    const options = await mobile.request.get(`${base}/api/student-progress?resource=options&optionKind=APPLICATION&studentId=${student}`);
    assert.equal(options.status(), 403);
    const mobilePage = await mobile.newPage();
    await mobilePage.goto(base + studentPath, { waitUntil: "domcontentloaded" });
    await mobilePage.getByRole("region", { name: "学业与服务轨迹" }).waitFor();
    assert.ok(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    const mobileFile = "candidate-student-360-zh-390.png";
    await mobilePage.screenshot({ path: path.join(output, mobileFile), animations: "disabled" });
    report.pages.push({ label: "student-360-authorized-mobile", screenshot: mobileFile, route: "/students", viewport: { width: 390, height: 900 }, locale: "zh-CN" });

    await client.query("begin");
    try {
      await client.query("select set_config('app.user_id',$1,true), set_config('app.workspace_id',$2,true),set_config('app.aal','aal2',true)", [owner.id, workspace]);
      await client.query("set local role crm_app");
      const { rows: [version] } = await client.query("select updated_at::text from public.contacts where id=$1", [contact]);
      await client.query("select public.archive_business_record($1,$2,null,$3,$4)", ["CONTACT", contact, version.updated_at, randomUUID()]);
      await client.query("commit");
    } catch (error) { await client.query("rollback"); throw error; }
    assert.equal((await context.request.get(`${base}/api/education?resource=studentTimeline&id=${student}`)).status(), 404);
    assert.equal((await context.request.get(`${base}/api/education?resource=studentFollowups&id=${student}`)).status(), 404);
    const { rows: [archived] } = await client.query("select archived_at::text from public.contacts where id=$1", [contact]);
    await client.query("begin");
    try {
      await client.query("select set_config('app.user_id',$1,true), set_config('app.workspace_id',$2,true),set_config('app.aal','aal2',true)", [owner.id, workspace]);
      await client.query("set local role crm_app");
      await client.query("select public.restore_recycle_record_command('workspace','CONTACT',$1,$2,$3)", [contact, archived.archived_at, randomUUID()]);
      await client.query("commit");
    } catch (error) { await client.query("rollback"); throw error; }
    assert.ok((await readTimeline()).items.some(item => item.source_id === receipt.id));
    console.log("[QA] Student 360: remote pagination and search, confirmed entry save and reload, exact link, owner access and bilingual responsive layout.");
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    try {
      await client.query("begin");
      await client.query("delete from public.record_collaborators where workspace_id=$1 and granted_by=any($2::uuid[])", [workspace, accounts]);
      if (student) {
        await client.query("delete from public.students where workspace_id=$1 and id=$2", [workspace, student]);
        await client.query("delete from public.contacts where workspace_id=$1 and id=$2", [workspace, contact]);
      }
      if (program) {
        await client.query("delete from public.product_cohorts where workspace_id=$1 and product_id=$2", [workspace, program.product]);
        await client.query("delete from public.products where workspace_id=$1 and id=$2", [workspace, program.product]);
        await client.query("delete from public.organizations where workspace_id=$1 and id=any($2::uuid[])", [workspace, [program.origin, program.target]]);
      }
      await client.query("delete from public.automation_events where workspace_id=$1 and actor_id=any($2::uuid[])", [workspace, accounts]);
      await client.query("delete from public.mutation_receipts where workspace_id=$1 and created_by=any($2::uuid[])", [workspace, accounts]);
      await client.query("update public.audit_events set actor_id=null where workspace_id=$1 and actor_id=any($2::uuid[])", [workspace, accounts]);
      const removed = await client.query("delete from app_auth.accounts where id=any($1::uuid[])", [accounts]);
      assert.equal(removed.rowCount, accounts.length);
      await client.query("commit");
      report.identity.cleaned += removed.rowCount;
    } catch (error) {
      await client.query("rollback");
      report.errors.push({ kind: "cleanup", message: String(error.message).slice(0, 260) });
    } finally { await client.end(); }
  }
};
