/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const { chromium1260Path, launchChromium1260 } = require("./lib/chromium-runtime-path.cjs");
const executable = chromium1260Path();
const base = (process.env.QA_BASE_URL || "http://localhost:3200").replace(/\/$/, "");
const output = path.resolve(
  process.env.QA_OUTPUT_DIR || "work/browser-qa-chromium-1260/captcha-fallback",
);

const viewport = { width: 1280, height: 720 };

async function captchaContext(browser, base, intercept) {
  const origin = new URL(base).origin;
  const context = await browser.newContext({ locale: "zh-CN", viewport });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.hostname === "challenges.cloudflare.com") return intercept(route);
    return route.abort();
  });
  return context;
}

async function runScenario({ browser, base, output }, name, intercept, timing, reason) {
  const context = await captchaContext(browser, base, intercept);
  try {
    const page = await context.newPage();
    const sameOriginCaptchaRequests = [];
    page.on("request", (request) => {
      const url = request.url();
      if (url.includes("/api/captcha/")) sameOriginCaptchaRequests.push(url);
    });
    const startedAt = Date.now();
    const [challenge] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === "/api/captcha/challenge", { timeout: 12_000 }),
      page.goto(`${base}/login`, { waitUntil: "domcontentloaded", timeout: 12_000 }),
      page.locator('[data-captcha-provider="altcha"] altcha-widget').waitFor({ state: "attached", timeout: 12_000 }),
    ]);
    const elapsedMs = Date.now() - startedAt;
    assert.ok(challenge.ok(), `${name} challenge returned ${challenge.status()}`);
    assert.equal(new URL(challenge.url()).searchParams.get("reason"), reason);
    const notice = await page.locator(".captcha-fallback-notice").innerText();
    assert.match(notice, /已自动切换到本地验证/);
    assert.ok(elapsedMs >= timing.minimumMs, `${name} switched too early (${elapsedMs}ms)`);
    assert.ok(elapsedMs <= timing.maximumMs, `${name} switched too late (${elapsedMs}ms)`);
    assert.ok(await page.evaluate(() => Boolean(customElements.get("altcha-widget"))), `${name} did not register the bundled ALTCHA widget`);
    const attribution = page.locator("altcha-widget .altcha-footer a");
    await attribution.waitFor({ state: "visible", timeout: 5_000 });
    const attributionSize = await attribution.evaluate(link => parseFloat(getComputedStyle(link).fontSize));
    assert.ok(attributionSize >= 12, `${name} ALTCHA attribution is only ${attributionSize}px`);
    assert.ok(sameOriginCaptchaRequests.length > 0, `${name} did not request a local challenge`);
    assert.ok(
      sameOriginCaptchaRequests.every((url) => url.startsWith(base)),
      `${name} emitted a cross-origin CAPTCHA API request`,
    );
    await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
    return { name, url: "/login", viewport, elapsedMs, notice, reason, attributionSize, sameOriginCaptchaRequests };
  } finally {
    await context.close();
  }
}

function runFallbackScenarios(options) {
  return Promise.all([
    runScenario(options, "script-load-failure", (route) => route.abort("failed"),
      { minimumMs: 0, maximumMs: 5_000 }, "script_load_failed"),
    runScenario(options, "load-timeout", (route) => route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: "/* intentionally no window.turnstile: timeout regression */",
    }), { minimumMs: 4_800, maximumMs: 6_500 }, "load_timeout"),
  ]);
}

const authRoutes = [
  { page: "/login", api: "/api/auth/login", action: "staff_login", token: "fixture-turnstile-login" },
  { page: "/forgot-password", api: "/api/auth/password-reset", action: "password_recovery", token: "fixture-turnstile-recovery" },
];

function turnstileFixture(route, token) {
  return route.fulfill({ contentType: "application/javascript", body: `
    window.turnstile = {
      render(container, options) {
        window.captchaFixture = { siteKey: options.sitekey, action: options.action };
        const confirm = document.createElement("button");
        confirm.type = "button";
        confirm.dataset.turnstileFixture = "confirm";
        confirm.textContent = "Verify";
        confirm.onclick = () => options.callback(${JSON.stringify(token)});
        container.append(confirm);
        options["before-interactive-callback"]();
        return "turnstile-fixture";
      },
      reset() {},
      remove() {},
    };
  ` });
}

async function runTurnstileScenario({ browser, base, output }, authRoute, expectedSiteKey, submitToServer) {
  const context = await captchaContext(browser, base, (route) => turnstileFixture(route, authRoute.token));
  try {
    if (!submitToServer) {
      await context.route(`${base}${authRoute.api}`, (route) => route.fulfill({
        status: authRoute.action === "staff_login" ? 401 : 200,
        json: { code: "INVALID_CREDENTIALS" },
      }));
    }
    const page = await context.newPage();
    await page.clock.install();
    await page.goto(`${base}${authRoute.page}`, { waitUntil: "domcontentloaded", timeout: 12_000 });
    const confirm = page.locator('[data-turnstile-fixture="confirm"]');
    await confirm.waitFor({ state: "visible", timeout: 10_000 });
    const rendered = await page.evaluate(() => window.captchaFixture);
    assert.ok(rendered.siteKey === expectedSiteKey, "The widget did not receive the expected runtime site key");
    assert.equal(rendered.action, authRoute.action);
    await page.clock.fastForward(7_250);
    assert.ok(await confirm.isVisible(), "The load timeout replaced an interactive Turnstile challenge");
    assert.equal(await page.locator('[data-captcha-provider="altcha"]').count(), 0);
    await confirm.click();
    await page.locator(".turnstile-status.verified").waitFor({ state: "visible", timeout: 5_000 });
    if (authRoute.action === "staff_login") {
      await page.locator('input[name="identifier"]').fill("fixture.nonexistent");
      await page.locator('input[name="password"]').fill("fixture-only-password");
    } else {
      await page.locator('input[name="email"]').fill("fixture-nonexistent@example.invalid");
    }
    const [response] = await Promise.all([
      page.waitForResponse((received) => new URL(received.url()).pathname === authRoute.api
        && received.request().method() === "POST", { timeout: 10_000 }),
      page.locator('form.auth-form button[type="submit"]').click(),
    ]);
    assert.deepEqual(response.request().postDataJSON().captchaProof, {
      provider: "turnstile", token: authRoute.token,
    });
    if (authRoute.action === "staff_login") {
      assert.equal(response.status(), 401);
      assert.equal((await response.json()).code, "INVALID_CREDENTIALS");
    } else {
      assert.equal(response.status(), 200);
      if (submitToServer) assert.equal((await response.json()).ok, true);
    }
    const name = `turnstile-${authRoute.action}`;
    await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
    return { name, url: authRoute.page, viewport, submitToServer };
  } finally {
    await context.close();
  }
}

async function runDisabledScenario({ browser, base, output }, authRoute) {
  let requests = 0;
  const context = await captchaContext(browser, base, (route) => {
    requests += 1;
    return route.abort();
  });
  try {
    const page = await context.newPage();
    const [challenge] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === "/api/captcha/challenge", { timeout: 8_000 }),
      page.goto(`${base}${authRoute.page}`, { waitUntil: "domcontentloaded", timeout: 8_000 }),
      page.locator('[data-captcha-provider="altcha"] altcha-widget').waitFor({ state: "attached", timeout: 8_000 }),
    ]);
    const { searchParams } = new URL(challenge.url());
    assert.ok(challenge.ok());
    assert.equal(searchParams.get("action"), authRoute.action);
    assert.equal(searchParams.get("reason"), "administrator_disabled");
    assert.equal(requests, 0);
    assert.match(await page.locator(".captcha-fallback-notice").innerText(), /管理员已关闭 Cloudflare Turnstile/);
    const name = `altcha-policy-${authRoute.action}`;
    await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
    return { name, url: authRoute.page, viewport };
  } finally {
    await context.close();
  }
}

module.exports = async function captchaQa({ browser, base, output, report }) {
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(base).hostname), "Captcha QA requires a local fixture");
  const options = { browser, base, output };
  if (process.env.QA_CAPTCHA_POLICY === "disabled") {
    for (const authRoute of authRoutes) report.pages.push(await runDisabledScenario(options, authRoute));
    return;
  }
  const expectedSiteKey = process.env.QA_CAPTCHA_SITE_KEY;
  assert.ok(expectedSiteKey, "Set QA_CAPTCHA_SITE_KEY to the fixture's runtime site key");
  for (const authRoute of authRoutes) {
    report.pages.push(await runTurnstileScenario(options, authRoute, expectedSiteKey, process.env.QA_CAPTCHA_SUBMIT === "1"));
  }
  report.pages.push(...await runFallbackScenarios(options));
};

async function main() {
  fs.mkdirSync(output, { recursive: true });
  assert.ok(fs.existsSync(executable), `Pinned Chromium 1260 is missing: ${executable}`);
  const browser = await launchChromium1260(executable, { args: ["--disable-gpu"] });
  try {
    const scenarios = await runFallbackScenarios({ browser, base, output });
    const report = {
      runAt: new Date().toISOString(),
      browser: "ms-playwright/chromium-1260",
      executable,
      browserVersion: browser.version(),
      baseUrl: base,
      scenarios,
    };
    fs.writeFileSync(path.join(output, "report.json"), JSON.stringify(report, null, 2));
    process.stdout.write(
      `CAPTCHA fallback QA passed ${scenarios.length} scenarios with Chromium ${report.browserVersion}.\n`,
    );
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error}\n`);
    process.exitCode = 1;
  });
}
