/* eslint-disable @typescript-eslint/no-require-imports */
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");

function chromium1260Path(environment = process.env, home = os.homedir(), exists = fs.existsSync, platform = process.platform) {
  if (environment.PLAYWRIGHT_CHROMIUM_1260_PATH) return environment.PLAYWRIGHT_CHROMIUM_1260_PATH;
  if (platform === "linux") {
    const cache = environment.PLAYWRIGHT_BROWSERS_PATH
      || path.join(environment.XDG_CACHE_HOME || path.join(home, ".cache"), "ms-playwright");
    const full = path.join(cache, "chromium-1260", "chrome-linux64", "chrome");
    const shell = path.join(cache, "chromium_headless_shell-1260", "chrome-headless-shell-linux64", "chrome-headless-shell");
    return exists(full) ? full : exists(shell) ? shell : full;
  }
  const cache = environment.PLAYWRIGHT_BROWSERS_PATH || path.join(environment.LOCALAPPDATA
    || path.join(environment.USERPROFILE || home, "AppData", "Local"), "ms-playwright");
  const chromium = path.join(cache, "chromium-1260", "chrome-win64", "chrome.exe");
  const shell = path.join(cache, "chromium_headless_shell-1260", "chrome-headless-shell-win64", "chrome-headless-shell.exe");
  // Both builds are pinned to 1260; never fall back to another installed revision.
  return exists(chromium) ? chromium : exists(shell) ? shell : chromium;
}

const playwrightCoreVersion = require("../../package.json").devDependencies["playwright-core"];
const browserVersion = "161.0.8219.4";

async function launchChromium1260(executablePath, options = {}) {
  if (!/(^|[\\/])chromium(?:_headless_shell)?-1260[\\/]/.test(path.resolve(executablePath))) {
    throw Error("Expected pinned Chromium revision directory");
  }
  const driver = process.env.PLAYWRIGHT_CORE_PATH || "playwright-core";
  if (require(`${driver}/package.json`).version !== playwrightCoreVersion) {
    throw new Error(`Browser QA requires Playwright Core ${playwrightCoreVersion}`);
  }
  const { chromium } = require(driver);
  const browser = await chromium.launch({ ...options, headless: true, executablePath });
  const actual = browser.version();
  if (actual !== browserVersion) {
    await browser.close();
    throw new Error(`Chromium 1260 requires ${browserVersion}, received ${actual}`);
  }
  return browser;
}

module.exports = { chromium1260Path, launchChromium1260, playwrightCoreVersion, browserVersion };
