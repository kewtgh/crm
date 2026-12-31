import runtime from "./lib/chromium-runtime-path.cjs";
import assert from "node:assert/strict";
const browser=await runtime.launchChromium1260(runtime.chromium1260Path());
try{
  const page=await browser.newPage();
  await page.setContent('<button>Confirm</button><output></output>');
  await page.evaluate(()=>document.querySelector("button").onclick=()=>document.querySelector("output").textContent="confirmed");
  await page.getByRole("button",{name:"Confirm"}).click();
  assert.equal(await page.locator("output").textContent(),"confirmed");
  console.log(process.platform,"Chromium 1260",browser.version(),"Playwright",runtime.playwrightCoreVersion);
}finally{await browser.close()}
