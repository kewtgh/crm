import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../components/i18n-provider.tsx";
import { Pagination } from "../components/ui.tsx";
import { en } from "../lib/i18n/locales/en.ts";
import { customerDetailTabs } from "../lib/customer-detail-tabs.ts";
import { zhV3130, enV3130 } from "../lib/i18n/locales/v3130.ts";
const source = file => readFile(new URL(`../${file}`, import.meta.url), "utf8");

test("customer tabs distinguish institution contacts from households and omit peer contacts for a person", () => {
  assert.equal(customerDetailTabs("ORGANIZATION").find(tab => tab.key === "people").label, "detail.organizationContacts");
  assert.equal(customerDetailTabs("HOUSEHOLD").find(tab => tab.key === "people").label, "detail.familyMembers");
  assert.ok(!customerDetailTabs("CONTACT", true).some(tab => tab.key === "people"));
  assert.ok(customerDetailTabs("CONTACT", true).some(tab => tab.key === "privacy"));
  assert.ok(customerDetailTabs("ORGANIZATION", false, true).some(tab => tab.key === "history"));
});
test("contact projections preserve correct subject boundary and show assigned owner", async () => {
  const repo = await source("lib/customer-operations-repository.ts");
  assert.match(repo, /next_follow_up_at,owner_id&organization_id/);
  assert.match(repo, /limit=51`,subject==="ORGANIZATION"\)/);
  const panel = await source("components/customer-operations-panel.tsx");
  assert.match(panel, /subject==="HOUSEHOLD"&&<section className="detail-section"><h3>\{t\("nav.students"\)/);
  assert.doesNotMatch(panel, /customerOps.tab.people/);
  assert.match(panel, /count:data.entries.length/);
});
test("product deletion stays behind a disclosure and retains guarded confirmation", async () => {
  const page = await source("components/products-page.tsx"), detail = await source("components/product-detail-panel.tsx");
  assert.match(page, /canDeleteProduct&&<MoreActions/);
  assert.match(page, /SUPER_ADMIN.*ADMIN/);
  assert.match(page, /deleteProduct&&<ConfirmDialog/);
  assert.match(detail, /canDelete&&<MoreActions/);
  assert.match(detail, /product.prices.map/);
  assert.match(detail, /maximumFractionDigits:2/);
  assert.doesNotMatch(page, /product-action-button delete/);
  const disclosure = await source("components/action-disclosure.tsx");
  assert.match(disclosure, /pointerdown/); assert.match(disclosure, /event.key === "Escape"/);
  assert.match(await source("components/more-actions.tsx"), /<ActionDisclosure label=\{label\} menu/);
});
test("suggestion review and automation share navigation while retaining independent canonical guards", async () => {
  const {navigationDestinations,visibleDestinations}=await import('../lib/navigation-destinations.ts');
  const entry=navigationDestinations.find(item=>item.id==='assistance');
  assert.equal(entry.space,'governance');assert.deepEqual(entry.anyCapabilities,['ai.review','automation.manage']);
  assert.equal(visibleDestinations('ADMIN').filter(item=>item.id==='assistance').length,1);
  assert.ok(!navigationDestinations.some(item=>['ai','automation'].includes(item.id)));
  assert.match(await source("app/(crm)/ai/page.tsx"), /requireCapability\("ai.review"\)/);
  assert.match(await source("app/(crm)/automation/page.tsx"), /requireCapability\("automation.manage"\)/);
  const header = await source("components/assistance-workspace-header.tsx");
  assert.match(header, /capability:"ai.review"/); assert.match(header, /capability:"automation.manage"/);
});
test("shared detail tabs support roving focus, arrows, Home/End and bilingual labels", async () => {
  const tabs = await source("components/detail-tabs.tsx");
  for (const key of ["ArrowLeft", "ArrowRight", "Home", "End"]) assert.ok(tabs.includes(key));
  assert.match(tabs, /tabIndex=\{active === item.key \? 0 : -1\}/);
  assert.match(tabs, /aria-labelledby/); assert.match(tabs, /useId/);
  assert.deepEqual(Object.keys(zhV3130).sort(), Object.keys(enV3130).sort());
  for (const key of Object.keys(zhV3130)) { assert.ok(zhV3130[key]); assert.ok(enV3130[key]); }
});
test("global primary palette is calm teal, readable, and removes legacy purple gradients", async () => {
  const tokens = await source("app/globals.css"), components = await source("app/ui-system.css");
  assert.match(tokens, /--brand: #176b79/);
  assert.match(tokens, /--control-height: 40px/);
  assert.match(tokens, /--control-height: 44px/);
  assert.match(components, /flex-wrap: nowrap/);
  assert.match(components, /prefers-reduced-motion/);
  assert.match(await source("app/layout.tsx"), /ui-system.css/);
  for (const file of ["app/v200.css", "app/ui-system.css", "app/workspace-density.css", "app/workspace-theme.css"]) {
    assert.doesNotMatch(await source(file), /--(?:brand|ink|muted|surface|canvas|line):/);
  }
  for (const file of ["app/globals.css", "app/v270.css"]) assert.doesNotMatch(await source(file), /#(?:322078|5b3bb2|7250c8|28165f|422889|30206e)/i);
  const luminance = hex => { const channels = hex.match(/../g).map(c => parseInt(c,16)/255).map(c => c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4); return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722; };
  const token = name => tokens.match(new RegExp(`--${name}: #([\\da-f]{6})\\b`, "i"))[1];
  for (const [foreground, background, minimum = 4.5] of [
    [token("surface"), token("brand")], [token("surface"), token("brand-hover")],
    [token("muted"), token("canvas")], [token("muted"), token("surface")],
    [token("success"), token("positive-soft")], [token("information"), token("blue-soft")],
    [token("warning"), token("amber-soft")], [token("danger"), token("red-soft")],
    ["a1bbc5", token("sidebar")], [token("control-border"), token("surface"), 3],
  ]) {
    const values = [luminance(foreground),luminance(background)].sort((a,b)=>b-a);
    assert.ok((values[0]+.05)/(values[1]+.05)>=minimum, `${foreground} on ${background} meets ${minimum}:1`);
  }
});

test("filter toolbars keep the field and actions aligned with the common control height", async () => {
  const css = await source("app/workflow-experience.css");
  assert.match(css, /\.filter-toolbar\s*\{[^}]*align-items:end/);
  assert.match(css, /\.filter-toolbar > \.field\s*\{\s*margin:0/);
  assert.match(css, /\.filter-toolbar-actions\s*\{[^}]*min-height:var\(--control-height\)[^}]*align-items:center/);
  assert.doesNotMatch(css, /\.action-review-controls[^{}]*\{[^}]*?(?:translate|margin-top:-)/);
});

test("pagination retains page size for small result sets and page navigation where applicable", () => {
  const render = (page, totalPages, total) => renderToStaticMarkup(createElement(I18nProvider,
    { initialLocale: "en", initialMessages: en }, createElement(Pagination, {
      page, totalPages, total, pageSize: 20, onPage() {}, onPageSize() {},
    })));
  assert.match(render(1, 1, 0), /<select\b/);
  assert.doesNotMatch(render(1, 1, 0), /pagination-pages/);
  assert.match(render(2, 4, 62), /pagination-pages/);
  assert.match(render(2, 4, 62), /aria-current="page">2<\/button>/);
});
