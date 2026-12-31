export const phases = [
  { name: "01-public", timeout: 45, env: { QA_SCOPE: "public" } },
  {
    name: "02-manager-core-a", timeout: 75,
    env: {
      QA_SCOPE: "routes", QA_LABEL: "core-a",
      QA_ROUTES: "/dashboard,/action-center,/schools,/people,/calendar,/tasks,/messages,/products",
      QA_MOBILE_ROUTES: "/dashboard,/action-center,/calendar,/messages",
      QA_TABLET_ROUTES: "/dashboard",
    },
  },
  {
    name: "03-manager-core-b", timeout: 90,
    env: {
      QA_SCOPE: "routes", QA_LABEL: "core-b",
      QA_ROUTES: "/finance,/students,/households,/leads,/opportunities,/contracts",
      QA_MOBILE_ROUTES: "/finance,/students,/households,/leads,/opportunities,/contracts",
      QA_TABLET_ROUTES: "/finance,/students",
    },
  },
  {
    name: "04-manager-operations", timeout: 90,
    env: {
      QA_SCOPE: "routes", QA_LABEL: "operations",
      QA_ROUTES: "/imports,/duplicates,/data-quality,/guardian-portal,/progression,/growth,/privacy-requests",
      QA_MOBILE_ROUTES: "/imports,/duplicates,/data-quality,/guardian-portal",
      QA_TABLET_ROUTES: "/imports",
    },
  },
  {
    name: "05-manager-insights", timeout: 90,
    env: {
      QA_SCOPE: "routes", QA_LABEL: "insights",
      QA_ROUTES: "/sales/performance,/sales/allocation,/analytics/consumption,/automation,/ai,/reports,/reports/exports,/reports/marketing,/help",
      QA_MOBILE_ROUTES: "/analytics/consumption,/reports,/reports/exports,/help",
    },
  },
  {
    name: "06-settings", timeout: 60,
    env: {
      QA_SCOPE: "routes", QA_LABEL: "settings",
      QA_ROLE: "SALES_SPECIALIST",
      QA_ROUTES: "/settings/profile,/settings/account,/settings/notifications,/settings/security,/settings/privacy",
      QA_MOBILE_ROUTES: "/settings/notifications,/settings/security,/settings/privacy",
    },
  },
  {
    name: "07-admin", timeout: 75,
    env: {
      QA_SCOPE: "routes", QA_LABEL: "admin", QA_ROLE: "SUPER_ADMIN",
      QA_ROUTES: "/action-center,/admin,/admin/approvals,/admin/operations,/admin/users,/admin/recycle-bin,/admin/security",
      QA_MOBILE_ROUTES: "/admin,/admin/approvals,/admin/operations,/admin/users,/admin/recycle-bin,/admin/security",
    },
  },
  { name: "08-notification", timeout: 45, env: { QA_SCOPE: "notification" } },
  { name: "09-workflows", timeout: 90, env: { QA_SCOPE: "workflows" } },
  { name: "10-support", timeout: 45, env: { QA_SCOPE: "support" } },
];

function single(name,timeout=55){
  return {name,timeout,env:{QA_SCOPE:name==="forms"?"structured-inputs":name}};
}
phases.push(single("ui-system"),{name:"management",timeout:420,env:{}},{name:"finance-setup",timeout:360,env:{}});
export const releasePhases=phases.map(x=>x.name);
const standalone=[
  "academic-development","action-review","admission-milestones","admissions-workflow-instances",
  "admissions-workflow-templates","ai-platform","analytics-finance","applications",
  "approval-review","business-continuity","calendar-exports","captcha",
  "channel-analytics","channel-commercial","commercial-links","commission-agreements",
  "commission-ledger","communications-recovery","contract-documents","contract-extraction",
  "customer-operations","education-business","education-journey","enrollments",
  "family-purchasing","forms","frontline-dashboard","frontline-leads",
  "global-discovery","import-sets","import-v2","interaction-directories",
  "interaction-mutations","lead-pool-activation","lifecycle-actions","management-attention",
  "management-experience","management-overview","management-trends","notification-integrity",
  "operational-readiness","operations-repair","operations-usability","personal-governance",
  "personal-settings","privacy-calendar","product-cohorts","quality-triage",
  "record-accounts","record-students","recycle-recovery","revenue-workspace",
  "service-continuity","staff-lifecycle","student-360","student-ai",
  "student-lifecycle","student-progress","student-reports","student-success",
  "student-success-operations","student-success-outcomes","task-completion","ux-closure",
  "ux-foundation","ux-refinements","workflow-quality","workspace-density",
  "workspace-followup","workspace-redesign-records","workspace-redesign-tools",
];
export const browserPhases=[...phases,single("customer-research",95),single("product-acceptance",240),
  ...standalone.map(name=>single(name))];
export const findPhase=name=>browserPhases.filter(x=>x.name===name);
