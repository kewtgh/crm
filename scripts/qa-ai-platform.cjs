/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const https = require("node:https");
const { join } = require("node:path");
const { spawnSync } = require("node:child_process");
const pg = require("pg");

const api = "/api/ai-assist";
const management = "/api/admin/ai";
const workspace = "00000000-0000-4000-8000-000000000001";
const modelKey = "fictional-assistant";
const outputs = [
  ["one appointment", { title: "Fictional planning session", date: "2030-01-07", time: "14:00", relatedRoles: ["school coordinator", "contact"], reminder: 1440, missingInformation: [] }],
  ["independent task", { tasks: [{ title: "Fictional follow-up task", description: "Review the plan.", dueOn: "2030-01-07" }], missingInformation: [] }],
  ["professional email", { subject: "Fictional update", body: "Here is the plan for discussion.", missingInformation: [] }],
  ["contact fields", { summary: "The contact has an open follow-up.", evidence: ["CONTACT_STATUS"], limitations: [], missingInformation: [] }],
];

async function fixture() {
  const hits = [];
  const endpoint = new URL(process.env.QA_AI_FIXTURE_URL);
  assert.equal(endpoint.hostname, "127.0.0.1");
  const server = https.createServer({ cert: readFileSync(process.env.QA_AI_CERT_PATH), key: readFileSync(process.env.QA_AI_KEY_PATH) }, async (req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: modelKey }] }));
    if (req.url !== "/v1/chat/completions" || req.headers.authorization !== "Bearer fictional-test-marker") { res.writeHead(401); return res.end(); }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const value = JSON.parse(Buffer.concat(chunks).toString());
    const input = JSON.parse(value.messages[1].content);
    hits.push({ ...input, system: value.messages[0].content });
    const text = typeof input.data === "string" ? input.data : "";
    if (text.includes("interrupt")) { req.socket.destroy(); return; }
    if (text.includes("held")) await new Promise((resolve) => setTimeout(resolve, 650));
    const reply = text.includes("malformed") ? { irrelevant: true } : outputs.find(([phrase]) => value.messages[0].content.includes(phrase))?.[1] ?? { text: "Fictional reviewed text", limitations: [] };
    const content = JSON.stringify(reply);
    return res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }],
      ...(text.includes("unmetered") ? {} : { usage: { prompt_tokens: 100, completion_tokens: 25 } }) }));
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(Number(endpoint.port), "127.0.0.1", resolve); });
  return { hits, server, endpoint: endpoint.href.replace(/\/$/, "") };
}

async function browserFor(browser, base, identity, locale = "en") {
  const context = await browser.newContext({ locale, viewport: { width: 1440, height: 900 } });
  await context.addCookies([
    { name: "crm_session", value: identity.token.access_token, url: base, httpOnly: true, sameSite: "Lax" },
    { name: "crm_csrf", value: identity.token.csrf_token, url: base, sameSite: "Lax" },
    { name: "lumina-locale", value: locale, url: base, sameSite: "Lax" },
  ]);
  const headers = { origin: base, "x-csrf-token": identity.token.csrf_token };
  const json = async (method, route, data, expected) => {
    const response = await context.request.fetch(base + route, { method, headers, data });
    const body = await response.json();
    assert.ok(expected ? response.status() === expected : response.ok(), `${method} ${route} ${response.status()} ${body.code ?? ""}`);
    return body;
  };
  return { context, json };
}

module.exports = async function qaAiPlatform({ browser, base, output, report, createIdentity }) {
  assert.equal(process.env.QA_AI_PLATFORM_TEST, "1");
  const database = new URL(process.env.DATABASE_ADMIN_URL);
  assert.equal(database.hostname, "127.0.0.1");
  assert.equal(database.pathname, "/lumina_ai_verify");
  assert.equal(process.env.CRM_WORKSPACE_ID, workspace);
  const db = new pg.Client({ connectionString: database.href });
  await db.connect();
  const { hits, server, endpoint } = await fixture();
  const contexts = [];
  const actors = [];
  const identity = async (role, label) => {
    const value = await createIdentity(role, label);
    actors.push(value.id);
    return value;
  };
  try {
    const admin = await identity("SUPER_ADMIN", "ai-admin");
    const staff = await identity("SALES_MANAGER", "ai-staff");
    const outsider = await identity("SALES_SPECIALIST", "ai-other");
    const secondWorkspace = randomUUID();
    await db.query("insert into public.workspaces(id,slug,name) values($1,$2,'Fictional isolated workspace')", [secondWorkspace, `qa-${secondWorkspace}`]);
    await db.query("update public.workspace_memberships set workspace_id=$2 where user_id=$1", [outsider.id, secondWorkspace]);
    const a = await browserFor(browser, base, admin), s = await browserFor(browser, base, staff), o = await browserFor(browser, base, outsider);
    contexts.push(a.context, s.context, o.context);
    const providerId = randomUUID(), modelId = randomUUID(), contactId = randomUUID(), orgId = randomUUID();
    await db.query(`insert into public.organizations(id,workspace_id,name_zh,name_en,owner_id,created_by)
      values($1,$2,'示例学校','Fictional school',$3,$3)`, [orgId, workspace, staff.id]);
    await db.query(`insert into public.contacts(id,workspace_id,name_zh,name_en,email,contact_status,owner_id,created_by)
      values($1,$2,'示例联系人','Fictional contact','fictional-contact@example.invalid','FOLLOW_UP',$3,$3)`, [contactId, workspace, staff.id]);
    const command = (value) => a.json("POST", management, value);
    assert.deepEqual((await s.json("GET", `${api}?view=available`)).routes, []);
    await s.json("GET", management, undefined, 403);
    await command({ kind: "provider", id: providerId, version: 0, apiKey: "fictional-test-marker", settings: {
      name: "Fictional TLS gateway", kind: "COMPATIBLE", baseUrl: endpoint, enabled: true, dataClass: "INTERNAL", policyReference: "Fictional QA policy",
      timeoutSeconds: 3, concurrency: 1, requestsPerMinute: 100, monthlyMicros: 1_000_000,
    } });
    assert.deepEqual((await command({ kind: "discover", id: providerId })).ids, [modelKey]);
    await command({ kind: "model", id: modelId, providerId, modelKey, version: 0, settings: {
      name: "Fictional model", enabled: true, outputMode: "NATIVE_JSON", contextWindow: 16000, maxOutput: 1200,
      rateCard: { input: 1_000_000, output: 2_000_000, cached: null, cacheWrite: null, effectiveOn: "2020-01-01" },
    } });
    const routes = ["text.translate", "text.rewrite", "contact.summary", "communication.draft", "task.extract", "calendar.extract"];
    await command({ kind: "prompt", route: routes[0], version: 0, guidance: "Preserve the level of formality." });
    const adminPage = await a.context.newPage();
    adminPage.on("pageerror", (error) => report.errors.push({ kind: "pageerror", message: error.message }));
    await adminPage.goto(`${base}/admin/ai`);
    await adminPage.locator(".ai-management h1").waitFor();
    const tabs = adminPage.getByRole("tab");
    await tabs.nth(3).click();
    await tabs.nth(3).press("ArrowRight");
    assert.equal(await tabs.nth(4).getAttribute("aria-selected"), "true");
    assert.equal(await tabs.nth(4).evaluate((element) => element === document.activeElement), true);
    await adminPage.setViewportSize({ width: 390, height: 900 });
    const prompt = adminPage.getByRole("tabpanel").locator("details.ai-config-section").nth(1);
    await prompt.locator(":scope > summary").click();
    await prompt.locator(".ai-template summary").click();
    const template = await prompt.locator(".ai-template p").innerText();
    const guidance = prompt.locator('textarea[name="guidance"]');
    assert.equal(await guidance.inputValue(), template);
    await guidance.fill("Fictional draft text");
    await prompt.getByRole("button", { name: /^(Use recommended text|填入推荐内容)$/ }).click();
    assert.equal(await guidance.inputValue(), template);
    const publishButton = prompt.locator('button[type="submit"]');
    const control = await publishButton.evaluate((button) => {
      const token = document.createElement("span");
      token.style.color = "var(--brand)";
      button.parentElement.append(token);
      const themed = getComputedStyle(token).color === getComputedStyle(button).backgroundColor;
      token.remove();
      return { themed, height: button.getBoundingClientRect().height };
    });
    assert.ok(control.themed && control.height >= 44, JSON.stringify(control));
    await adminPage.screenshot({ path: join(output, "ai-admin-prompts-mobile.png") });
    assert.equal(await adminPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false);
    const published = adminPage.waitForResponse((response) => new URL(response.url()).pathname === management && response.request().method() === "POST");
    await publishButton.click();
    assert.equal((await published).ok(), true);
    await prompt.getByText(/(?:Latest workspace prompt|最新工作区提示词).*v1/).waitFor();
    const savedPrompt = (await a.json("GET", management)).prompts.find(({ route_key }) => route_key === "text.rewrite");
    assert.equal(savedPrompt.guidance, template);
    if (await adminPage.locator("html").getAttribute("lang") !== "en") await adminPage.locator("button.locale-switcher").click();
    await adminPage.getByRole("tab", { name: "Routes", exact: true }).waitFor();
    await adminPage.getByRole("tab", { name: "Routes", exact: true }).click();
    const rewrite = adminPage.getByRole("tabpanel").locator("details.ai-config-section").nth(1);
    await rewrite.locator(":scope > summary").click();
    assert.equal(await rewrite.locator('select[name="promptVersion"]').inputValue(), "crm-v1");
    assert.equal(await rewrite.locator('select[name="primaryModel"]').inputValue(), "");
    assert.equal(await rewrite.locator('input[name="enabled"]').isChecked(), false);
    await rewrite.locator('select[name="primaryModel"]').selectOption(modelId);
    await rewrite.locator('input[name="enabled"]').check();
    await rewrite.locator('input[name="maxCostMicros"]').fill("0.1");
    const routeSaved = adminPage.waitForResponse((response) => new URL(response.url()).pathname === management && response.request().method() === "POST");
    await rewrite.locator('button[type="submit"]').click();
    assert.equal((await routeSaved).ok(), true);
    const rewriteSettings = (await a.json("GET", management)).routes.find(({ route_key }) => route_key === "text.rewrite").settings;
    assert.equal(rewriteSettings.builtInPrompt, "crm-v1");
    assert.equal(rewriteSettings.promptVersion, 0);
    for (const route of routes.filter((key) => key !== "text.rewrite")) await command({ kind: "route", route, version: 0, settings: {
      enabled: true, primaryModel: modelId, fallbackModels: [], promptVersion: route === routes[0] ? 1 : 0,
      dataClass: "INTERNAL", maxInputBytes: 8000, maxOutputTokens: 600, maxAttempts: 1, timeoutSeconds: 3, maxCostMicros: 100_000, temperature: null,
    } });
    const policy = { enabled: true, monthlyMicros: 1_000_000, userMonthlyMicros: 1_000_000, moduleMonthlyMicros: 1_000_000, userDailyAttempts: 100 };
    await command({ kind: "policy", version: 0, settings: policy });
    assert.ok(!JSON.stringify(await a.json("GET", management)).includes("fictional-test-marker"));
    assert.deepEqual(new Set((await s.json("GET", `${api}?view=available`)).routes), new Set(routes));
    assert.deepEqual((await o.json("GET", `${api}?view=available`)).routes, []);
    const input = (route, text = "Fictional planning input") => ({ route, requestKey: randomUUID(), locale: "en", ...(route === "contact.summary" ? { contactId } : { text, sanitized: true }) });
    const generate = async (route, text) => (await s.json("POST", api, input(route, text))).draft;
    const review = async (draft, output) => (await s.json("PATCH", api, { operation: "review", requestKey: draft.requestKey, decision: output ? "EDITED" : "ACCEPTED", decisionKey: randomUUID(), ...(output ? { output } : {}) })).draft;
    const original = input("text.rewrite");
    const text = (await s.json("POST", api, original)).draft;
    assert.equal(text.output?.text, "Fictional reviewed text", text.failure);
    assert.ok(hits.at(-1).system.includes(template));
    const calls = hits.length;
    assert.equal((await s.json("POST", api, original)).draft.requestKey, text.requestKey);
    assert.equal(hits.length, calls);
    assert.deepEqual((await o.json("GET", `${api}?requestKey=${text.requestKey}`)).drafts, []);
    await s.json("POST", api, { ...original, text: "Different input" }, 409);
    assert.equal((await review(text, { text: "Reviewed change", limitations: [] })).output.text, "Reviewed change");
    const summary = await generate("contact.summary");
    assert.deepEqual(summary.output?.evidence, ["CONTACT_STATUS"], summary.failure);
    assert.deepEqual(hits.at(-1).data, { CONTACT_TYPE: "CONTACT", CONTACT_STATUS: "FOLLOW_UP" });
    await db.query("update public.contacts set contact_status='CONNECTED',updated_at=now() where id=$1", [contactId]);
    assert.equal((await s.json("GET", `${api}?requestKey=${summary.requestKey}`)).drafts[0].failure, "AI_SOURCE_CHANGED");
    const mail = await review(await generate("communication.draft"));
    assert.equal(mail.output.subject, "Fictional update");
    assert.equal((await db.query("select count(*)::int total from public.communication_threads where subject=$1", [mail.output.subject])).rows[0].total, 0);
    const task = await review(await generate("task.extract"));
    const taskBody = { operation: "create", nameEn: task.output.tasks[0].title, relatedType: "ORGANIZATION", relatedId: orgId, contact: "Fictional school", priority: "NORMAL",
      dueAt: "2030-01-07T06:00:00.000Z", aiDraft: { key: task.requestKey, index: 0 } };
    assert.equal((await s.json("POST", "/api/crm/tasks", taskBody)).item.id, (await s.json("POST", "/api/crm/tasks", taskBody)).item.id);
    const appointment = await review(await generate("calendar.extract"));
    const calBody = { ...appointment.output, locale: "en", type: "meeting", channel: "", relations: [{ type: "ORGANIZATION", id: orgId }, { type: "CONTACT", id: contactId }], requestKey: appointment.requestKey, aiDraftKey: appointment.requestKey };
    const saved = await s.json("POST", "/api/calendar", calBody);
    assert.equal((await s.json("POST", "/api/calendar", calBody)).item.id, saved.item.id);
    assert.equal((await db.query("select count(*)::int total from public.appointment_relations where appointment_id=$1", [saved.item.id])).rows[0].total, 2);
    assert.equal((await generate("text.rewrite", "Fictional malformed result")).failure, "AI_OUTPUT_INVALID");
    await s.json("POST", api, input("text.rewrite", "qa@example.invalid"), 422);
    assert.equal((await generate("text.translate", "Fictional unmetered result")).costUnknown, true);
    const cut = await generate("text.translate", "Fictional interrupt request");
    assert.equal(cut.costUnknown, true);
    assert.equal(cut.state, "FAILED");
    const beforeHold = hits.length;
    const held = generate("text.translate", "Fictional held request");
    for (let tries = 0; hits.length === beforeHold && tries < 100; tries++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal((await generate("text.translate")).failure, "AI_REQUEST_LIMIT");
    assert.equal((await held).state, "SUCCEEDED");
    await command({ kind: "policy", version: 1, settings: { ...policy, monthlyMicros: 0 } });
    assert.equal((await generate("text.translate")).failure, "AI_BUDGET_EXHAUSTED");
    await command({ kind: "policy", version: 2, settings: policy });
    const status = await a.json("GET", management);
    assert.equal(status.totals.unknownCount, 2);
    await command({ kind: "reconcile", attemptId: status.activity.find((attempt) => attempt.state === "UNKNOWN").id, confirmedMicros: 81 });
    await db.query("update public.ai_platform_runs set expires_at=now()-interval '1 day' where request_key=$1", [text.requestKey]);
    await db.query(`update public.ai_provider_attempts set state='RESERVED',cost_micros=null,lease_expires_at=now()-interval '1 second'
      where run_id=(select id from public.ai_platform_runs where request_key=$1)`, [cut.requestKey]);
    const worker = spawnSync(process.execPath, ["scripts/process-generated-jobs.mjs"], { encoding: "utf8", timeout: 10000, windowsHide: true });
    assert.equal(worker.status, 0, worker.stderr);
    assert.equal((await db.query("select output_envelope from public.ai_platform_runs where request_key=$1", [text.requestKey])).rows[0].output_envelope, null);
    assert.equal((await db.query("select state from public.ai_provider_attempts where run_id=(select id from public.ai_platform_runs where request_key=$1)", [cut.requestKey])).rows[0].state, "UNKNOWN");
    console.log("PASS actual AI Web, local HTTPS Provider, PostgreSQL and Worker journeys");

    await adminPage.setViewportSize({ width: 1440, height: 900 });
    await adminPage.goto(`${base}/admin/ai`);
    await adminPage.locator(".ai-management h1").waitFor();
    await adminPage.getByRole("tab").nth(6).click();
    await adminPage.locator(".ai-table tbody tr").first().waitFor();
    assert.equal(await adminPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false);
    await adminPage.screenshot({ path: join(output, "ai-admin-activity.png") });
    const staffPage = await s.context.newPage();
    staffPage.on("pageerror", (error) => report.errors.push({ kind: "pageerror", message: error.message }));
    await staffPage.setViewportSize({ width: 390, height: 900 });
    await staffPage.goto(`${base}/ai`);
    const translate = staffPage.locator('[data-ai-route="text.translate"]');
    await translate.locator("summary").focus();
    await staffPage.keyboard.press("Enter");
    await translate.locator("textarea").fill("Fictional notice for browser QA");
    await translate.locator('input[type="checkbox"]').check();
    await translate.locator(".ai-platform-actions button").first().click();
    await translate.getByText("Fictional reviewed text", { exact: true }).waitFor();
    await translate.locator(".ai-draft-result .primary-button").click();
    await translate.getByText(/^(Accepted|已接受)$/).waitFor();
    assert.equal(await staffPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false);
    await staffPage.screenshot({ path: join(output, "ai-translate-mobile.png") });
    if (await staffPage.locator("html").getAttribute("lang") !== "en") await staffPage.locator("button.locale-switcher").click();
    await staffPage.waitForFunction(() => document.documentElement.lang === "en");
    await staffPage.getByRole("heading", { name: "AI Assist", exact: true }).waitFor();
    assert.equal(await staffPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false);
    report.pages.push({ label: "ai-admin-activity", route: "/admin/ai", checks: ["AAL2 administration", "provider activity"] },
      { label: "ai-admin-prompts-mobile", route: "/admin/ai", checks: ["keyboard tab focus", "390px no overflow", "shared brand and 44px publish control", "published template readback", "persisted route default reached TLS provider"] },
      { label: "ai-translate-mobile", route: "/ai", checks: ["keyboard expansion", "provider response", "persisted human review", "390px no overflow", "English locale switch"] });
  } finally {
    await Promise.all(contexts.map((entry) => entry.close()));
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    try {
      await db.query("begin");
      await db.query("delete from public.appointments where created_by=any($1::uuid[])", [actors]);
      await db.query("delete from public.crm_tasks where created_by=any($1::uuid[])", [actors]);
      await db.query("delete from public.reminders where recipient_id=any($1::uuid[])", [actors]);
      await db.query("delete from public.contacts where created_by=any($1::uuid[])", [actors]);
      await db.query("delete from public.organizations where created_by=any($1::uuid[])", [actors]);
      await db.query("update public.audit_events set actor_id=null where actor_id=any($1::uuid[])", [actors]);
      const removed = await db.query("delete from app_auth.accounts where id=any($1::uuid[])", [actors]);
      await db.query("commit");
      report.identity.cleaned += removed.rowCount;
    } catch (error) {
      await db.query("rollback").catch(() => undefined);
      report.errors.push({ kind: "cleanup", message: error.message });
    } finally { await db.end(); }
  }
};
