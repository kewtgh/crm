import { hasCapability, type Capability } from "./capabilities";
import { APP_ROLES, type AppRole } from "./roles";

export type NavigationSpace = "work" | "relationships" | "students" | "commercial" | "product" | "finance" | "management" | "governance" | "admin" | "account";
type Match = { pathname: string; descendants?: boolean; query?: Record<string, string>; notQuery?: Record<string, string> };
export type NavigationDestination = {
  id: string; space: NavigationSpace; labelKey: string; href: string;
  matches: readonly Match[]; capability?: Capability; anyCapabilities?: readonly Capability[]; roles?: readonly AppRole[];
  guard: "AUTH_RLS" | "CAPABILITY" | "ROLE_AND_CAPABILITY";
  secondary?: boolean; documentNavigation?: boolean;
  parentId?: string;
};
const entry = (id: string, space: NavigationSpace, labelKey: string, href: string, capability?: Capability, secondary = false): NavigationDestination => ({
  id, space, labelKey, href, capability, secondary, guard: capability ? "CAPABILITY" : "AUTH_RLS",
  matches: [{ pathname: href.split("?")[0], descendants: true }],
});
const adminRoles: readonly AppRole[] = ["ADMIN", "SUPER_ADMIN"];
const personalRoles=APP_ROLES.filter(role=>!adminRoles.includes(role));
export const navigationDestinations: readonly NavigationDestination[] = [
  entry("dashboard", "work", "nav.dashboard", "/dashboard"),
  entry("action-center", "work", "nav.actionCenter", "/action-center"),
  entry("tasks", "work", "ux.nav.tasks", "/tasks", "tasks.view"),
  entry("calendar", "work", "nav.calendar", "/calendar", "calendar.view"),
  {...entry("approvals", "work", "nav.personalApprovals", "/approvals"),roles:personalRoles},
  {...entry("personal-recycle", "admin", "nav.personalRecycle", "/recycle-bin"),roles:personalRoles},
  { ...entry("messages", "work", "workspace.communications", "/messages", "messages.view"), matches: [{ pathname: "/messages" }, { pathname: "/notifications" }, { pathname: "/guardian-portal", descendants: true }] },
  entry("organizations", "relationships", "nav.schools", "/schools"),
  entry("contacts", "relationships", "ux.nav.contacts", "/people"),
  { ...entry("students", "students", "ux.nav.students", "/students", "education.view"), matches: [{ pathname: "/students", descendants: true }, { pathname: "/households", notQuery: { tab: "families" } }] },
  { ...entry("families", "relationships", "ux.nav.families", "/households?tab=families", "education.view"), matches: [{ pathname: "/households", query: { tab: "families" } }] },
  entry("enrollments", "students", "ux.nav.enrollments", "/enrollments", "education.view"),
  entry("applications", "students", "ux.nav.applications", "/applications", "education.view"),
  entry("support", "students", "success.title", "/student-success", "education.view"),
  entry("progression", "students", "ux.nav.progression", "/progression", "progression.manage"),
  entry("leads", "commercial", "nav.leads", "/leads", "leads.view"),
  entry("opportunities", "commercial", "nav.opportunities", "/opportunities", "opportunities.view"),
  ...(["pricing","performance"] as const).map(view=>({
    ...entry("product-"+view,"product","ia."+view,"/products?view="+view),
    matches:[{pathname:"/products",query:{view}}]
  })),
  entry("product-operations","product","ia.productOperations","/product-operations","catalog.manage"),
  entry("product-costs","product","ia.productCosts","/product-costs","revenue.configuration.view"),
  entry("product-economics","product","ia.productEconomics","/product-economics","revenue.configuration.view"),
  entry("strategy","product","ia.strategy","/product-strategy","catalog.manage"),
  entry("products", "product", "nav.products", "/products"),
  { ...entry("research", "relationships", "nav.research", "/customer-research", "education.view"), matches: [{ pathname: "/customer-research", descendants: true }, { pathname: "/product-improvement", descendants: true }] },
  entry("contracts", "finance", "nav.contracts", "/contracts", "contracts.view"),
  entry("finance", "finance", "nav.finance", "/finance", "finance.view"),
  entry("revenue", "finance", "revenue.workspace", "/finance/revenue", "revenue.recognition.view"),
  {...entry("agreements","commercial","ia.agreements","/commissions?view=agreements","finance.view"),
    matches:[{pathname:"/commissions",query:{view:"agreements"}}]},
  entry("commissions", "finance", "ux.nav.commissions", "/commissions", "finance.view"),
  entry("growth", "commercial", "nav.growth", "/growth", "leads.view", true),
  entry("executive", "management", "management.title", "/reports/executive", "education.view"),
  entry("channels", "management", "channelAnalytics.title", "/reports/channels", "education.view"),
  { ...entry("performance", "management", "nav.performance", "/sales/performance", "performance.view"), matches: [{ pathname: "/sales/performance" }, { pathname: "/sales/allocation" }] },
  entry("reports", "management", "nav.reportCenter", "/reports", undefined, true),
  entry("consumption", "management", "nav.consumption", "/analytics/consumption", undefined, true),
  entry("exports", "governance", "nav.exports", "/reports/exports", "exports.request", true),
  entry("imports", "governance", "nav.imports", "/imports", "imports.view"),
  entry("quality", "governance", "nav.quality", "/data-quality", "dataQuality.manage"),
  entry("duplicates", "governance", "nav.duplicates", "/duplicates", "duplicates.manage"),
  entry("record-cleanup", "governance", "repair.cleanup", "/record-cleanup", undefined, true),
  entry("workflows", "students", "workflow.templates", "/workflow-templates", "education.view"),
  entry("education-business", "students", "business.title", "/education-business", "education.view", true),
  entry("privacy", "admin", "nav.privacyRequests", "/privacy-requests", "privacyRequests.manage", true),
  { ...entry("assistance", "work", "nav.assistance", "/ai", undefined, true), guard: "CAPABILITY", anyCapabilities: ["ai.review", "automation.manage"], matches: [{pathname:"/ai"}, {pathname:"/automation"}] },
  ...[
    ["admin", "nav.adminOverview", "/admin", "admin.access"],
    ["admin-approvals", "nav.approvals", "/admin/approvals", "admin.access"],
    ["admin-operations", "nav.operationsCenter", "/admin/operations", "admin.access"],
    ["admin-ai", "aiPlatform.title", "/admin/ai", "ai.usage.view"],
    ["admin-workspace", "nav.workspaceSettings", "/admin/workspace", "admin.access"],
    ["admin-users", "nav.users", "/admin/users", "users.manage"],
    ["admin-recycle", "nav.recycleBin", "/admin/recycle-bin", "admin.access"],
    ["admin-security", "nav.security", "/admin/security", "admin.access"],
  ].map(([id, labelKey, href, capability]) => ({ ...entry(id, id==="admin-approvals"?"work":"admin", labelKey, href, capability as Capability), guard: "ROLE_AND_CAPABILITY" as const, roles: id === "admin-recycle" ? ["SUPER_ADMIN" as const] : adminRoles, documentNavigation: true })),
  { ...entry("settings", "account", "nav.settings", "/settings/profile"), matches: [{ pathname: "/settings", descendants: true }] },
];

export function visibleDestinations(role: AppRole, assignedWork=false) {
  return navigationDestinations.filter(d => (assignedWork && d.id==="product-operations" && (role==="OPERATIONS_MANAGER" || role==="OPERATIONS_SPECIALIST")) || (!d.roles || d.roles.includes(role)) && (!d.capability || hasCapability(role, d.capability)) && (!d.anyCapabilities || d.anyCapabilities.some(capability => hasCapability(role, capability))))
    .map(d => d.id === "assistance" && !hasCapability(role, "ai.review") ? {...d, href:"/automation"} : d);
}
export function destinationMatches(destination: NavigationDestination, pathname: string, query: Pick<URLSearchParams, "get">) {
  return destination.matches.some(match => (pathname === match.pathname || Boolean(match.descendants && pathname.startsWith(`${match.pathname}/`)))
    && Object.entries(match.query ?? {}).every(([key, value]) => query.get(key) === value)
    && Object.entries(match.notQuery ?? {}).every(([key, value]) => query.get(key) !== value));
}
export function activeDestination(pathname: string, query: Pick<URLSearchParams, "get">, destinations: readonly NavigationDestination[]) {
  // Match against the complete contract before applying visibility: a restricted
  // child must never fall back to its accessible generic parent command.
  const winner = [...navigationDestinations].filter(d => destinationMatches(d, pathname, query))
    .sort((a, b) => Math.max(...b.matches.map(m => m.pathname.length)) - Math.max(...a.matches.map(m => m.pathname.length)))[0];
  return winner && destinations.find(d => d.id === winner.id);
}

// Presentation groups reference the original, individually guarded destinations.
// The first visible child is the landing page, even when the usual first is restricted.
export const sidebarSpaces = ["work","relationships","commercial","students","product","finance","management","governance","admin"] as const;
export const workspaceGroups = [
  {label:"ia.mine",ids:["dashboard","action-center","tasks"],tabs:["ia.overview","ia.action","ia.tasks"]},
  {label:"ia.academic",ids:["education-business","applications","workflows","progression"],tabs:["ia.admissions","ia.applications","ia.templates","ia.progression"]},
  {label:"ia.data",ids:["imports","exports"],tabs:["ia.import","ia.export"]},
  {label:"ia.quality",ids:["quality","duplicates","record-cleanup"],tabs:["ia.checks","ia.duplicates","ia.cleanup"]},
  {label:"ia.access",ids:["admin-workspace","admin-users"],tabs:["nav.workspaceSettings","nav.users"]},
  {label:"ia.operations",ids:["admin","admin-operations","admin-ai"],tabs:["nav.adminOverview","nav.operationsCenter","aiPlatform.title"]},
  {label:"ia.security",ids:["admin-security","privacy"],tabs:["nav.security","nav.privacyRequests"]},
];
const sidebarOrder = [
  "dashboard","calendar","messages","approvals","admin-approvals","assistance",
  "organizations","contacts","families","research","leads","opportunities","agreements","growth",
  "students","enrollments","education-business","support","strategy","products","product-pricing","product-operations","product-costs","product-performance","product-economics",
  "contracts","finance","revenue","commissions","executive","channels","performance","reports","consumption",
  "imports","quality","admin-workspace","admin","admin-security","admin-recycle","personal-recycle",
];
const sidebarLabels:Record<string,string>={
  executive:"ia.executive",channels:"ia.analytics",calendar:"ia.calendar",approvals:"ia.approvals","admin-approvals":"ia.approvals",assistance:"ia.assistance",
  organizations:"ia.organizations",growth:"ia.growth",support:"ia.support",commissions:"ia.commissions",
  finance:"ia.finance",contracts:"ia.contracts",performance:"ia.sales",products:"ia.products",
  consumption:"ia.consumption",reports:"ia.reports",revenue:"ia.revenue",enrollments:"ia.enrollments",
};
export function sidebarEntries(visible:readonly NavigationDestination[]){
  return sidebarOrder.flatMap(id=>{
    const group=workspaceGroups.find(g=>g.ids[0]===id);
    const tabs=(group?.ids??[id]).flatMap((child,i)=>{
      const item=visible.find(d=>d.id===child);
      return item?[{...item,labelKey:group?.tabs[i]??item.labelKey}]:[];
    });
    const first=tabs[0];
    return first?[{...first,labelKey:group?.label??sidebarLabels[id]??first.labelKey,tabs:group?tabs:[]}]:[];
  });
}
