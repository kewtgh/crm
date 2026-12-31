# Implementation status — v3.68.4 release candidate

## v3.68.4 · 收入设置与清理回执

收入工作区统一主体、筛选、记录及空状态。迁移 187 扩展[配置维护](REVENUE_CONFIGURATION.md)，保留历史制度、职责与已确认事实。[发布后清理](PRODUCTION_STORAGE.md)独立记录处理结果，不修改发布接受状态。

## v3.68.3 · 报告主体内部控制

[收入配置](REVENUE_CONFIGURATION.md)按主体申请双人或三人控制。默认三人，职责须另行核实和指派。[佣金归属政策](PRODUCT_ECONOMICS.md)允许两种政策职责分工。迁移 186 保留前 190 项迁移及原收入历史。技术支持不构成机构制度批准。

## v3.68.2 · 财务配置和渠道分析

[收入配置](REVENUE_CONFIGURATION.md)按会话、主体状态及有效职责提示，表单对字段错误、独立审批和原请求恢复分别处理。[渠道账户对比](CHANNEL_COMMERCIAL_ARCHITECTURE.md)使用数据库分页。新增 184、185 两项向前迁移，保留原 188 项，未启用真实政策或授予岗位。

## v3.68.1 · [工程治理与验证](ENGINEERING_GOVERNANCE.md)

测试清单、四层验证、浏览器证据和工作流已整合。未变更业务表、权限、正式政策及历史迁移。当前候选的实际结果以对应输入的回执为准。

## v3.68.0 · [发布前集中修复](V368_RELEASE_CONSOLIDATION.md)

新增迁移 179–183。单产品报价保留正式商业明细，受控修订后重新核实服务定义。新增多目标、独立研究引用、产品关系、跨阶段模块、运营后继计划与复盘观察。主体政策通过受控双人申请办理，员工批量导出独立审批。实际人员、政策及生产发布仍须另行授权。

## v3.67.1 · [Phase 10 综合验收](PHASE_10_INTEGRATED_ACCEPTANCE.md)

新增迁移 176–178。个人导出按已批准任务读取本人明确参与关系的最小佣金字段。运营计划与实际消耗支持有期限、逐范围的独立指派。佣金管理归属只接受经确认的有效政策，主体选择不再依赖可见条数。实际人员及机构政策未启用。工程证据与发布决定分开记录。

## v3.67.0 · [产品经济性](PRODUCT_ECONOMICS.md)

迁移 175 支持多个独立审批的报告主体，增加佣金归属决定和个人范围复核。经济性读取以同一快照验证收入、管理成本、应计及计价小时。机构佣金政策未启用时限制归属和正式贡献。无自动历史回填。

### v3.67.0 验收失败记录 · 个人导出的佣金范围（后续处理见 v3.67.1）

在 179 条迁移基线和 180 条迁移候选上，使用两条明确关联同一参与记录的合成佣金复现。隐私导出包含参与记录，未包含这两条应计。原 Worker 已调用 commissionPrivacyRecords，crm_worker 具备表级 SELECT，但 commission_accruals 当前没有适用的 Worker 行策略。依 Owner 决定，本轮保留原权限。后续单独确认应导出字段、审批及任务有效期，再验证仅限相应工作区、联系人及明确参与关系的导出和拒绝路径。此项不计为验证通过。

## v3.66.0 · [产品成本管理](PRODUCT_COST_MANAGEMENT.md)

迁移 174 增加实际消耗、来源成本、独立确认、分配、冲销与有限范围复核。

## v3.65.0 · [产品运营](PRODUCT_OPERATIONS.md)

迁移 173 新增产品与批次级计划、准备核验、资源确认、任务关联及复盘。

## v3.64.0 · [产品设计与服务定义](PRODUCT_DESIGN_AND_SPECIFICATION.md)

迁移 172 增加服务定义、独立审核及发布、报价与合同和批次引用。

## v3.63.0 · Phase 10A

[产品战略与规划](PRODUCT_STRATEGY_AND_PLANNING.md)新增战略、概念、组合和路线图，迁移 171。目录正式创建与规划草稿共享创建步骤。

## v3.62.4 — Navigation and workspaces

[Navigation map](NAVIGATION.md) covers nine sidebar groups, role-specific landing pages and route compatibility. Relationship health moves to the dashboard. No database, workflow or authority changes.

## v3.62.3 · Communication Center

The inbox now separates conversation filters, the chronological thread and optional customer context. The read-only context endpoint resolves the contact through the authorized thread. Send, retry, consent and recovery commands remain unchanged. See the UI design system for responsive behavior.


## v3.62.2 — Customer Intelligence navigation

Customer research and product improvement share one commercial navigation destination. Needs Library, Coverage Matrix, Product Improvement and Need Categories retain their original URLs and authorization. No data migration.

## v3.62.1 — Integrated acceptance

The Phase 9 scope is frozen. See [integrated acceptance](PHASE_9_INTEGRATED_ACCEPTANCE.md) for the candidate identity, isolated upgrade from v3.59.4, cross-role checks and outstanding release conditions. Historical test counts below apply only to their respective candidates.

## v3.62.0 — Customer needs and product improvement

[Product improvement](PRODUCT_IMPROVEMENT.md) connects reviewed research to versioned needs, product coverage, decisions, CRM tasks and human impact reviews. Migration 169 extends research erasure to downstream content. Product configuration, contracts and financial records remain independent. Joint acceptance was deferred to Phase 9D at this baseline.

## v3.61.0 — Customer research

[Customer Research](CUSTOMER_RESEARCH.md) adds a project workspace for authorized samples, evidence, reviewed findings, segments and personas. Migration 168 extends the existing privacy export and retention worker. Research cannot change product settings, issue marketing permission or dispatch AI.

## v3.60.1 — Product performance

[Product Intelligence](PRODUCT_INTELLIGENCE.md) adds permission-filtered product and cohort comparisons, monthly events, source details and a paged catalogue. Customer research stays separate.

## v3.60.0 — Product portfolio preview

[Product board](PRODUCT_INTELLIGENCE.md) adds lifecycle groups and per-currency collections comparison. Customer research remains pending.

## v3.59.4 — Production storage governance

See [storage maintenance](PRODUCTION_STORAGE.md) for pre-build admission, retention and recovery boundaries.

## v3.59.3 — Prisma 8 planning contract

The [planning project](DEPENDENCIES_V3593.md) uses the Prisma 8.0.1 CLI, PostgreSQL runtime
and matching platform packages. CI checks contract regeneration, types, and a disposable database.
CRM and the mail Worker retain their independent dependency trees. No CRM migration is required.

## v3.59.2 — Dependency refresh

The [dependency record](DEPENDENCIES_V3592.md) covers application, email Worker, planning tools and CI.
Node 26.15.1 LTS is the build pin. Existing supported hosts and builders retain their compatibility ranges.
No schema change or production rollout is included.

## v3.59.1 — V4.0 release preparation

Migration 167 bounds the enrollment lookup in the invoker-rights service view after a cold-statistics
management timeout. It preserves the workspace match and both access policies. Report lists also look up the linked
contact by ID under the caller's policies. Calendar labels use the minimum readable size and the
task filter check verifies selection after navigation and reload. Release fixtures cover startup
and job-health failure across resume. The feature set remains frozen at v3.59.0. This numeric preparation build keeps the existing release
checks. Verify clean archive bytes against Git with `node scripts/check-rc-snapshot.mjs FULL_SHA DIRECTORY`
before building. The [candidate record](V4_RELEASE_CANDIDATE.md) distinguishes synthetic recovery,
growth checks and release gates from the blocked production upgrade. The
[operator runbook](V4_PRODUCTION_RELEASE.md) requires a separate authorization and a reviewed fixed target.

## v3.59.0 — Phase 8 product acceptance

The [acceptance matrix](V4_PRODUCT_ACCEPTANCE.md) separates continuous family operations, independent negative branches, synthetic capacity measurements and upgrade checks. Use `QA_PHASE=product-acceptance` with the documented isolated setup. Commercial links, enrollment, management and current Revenue contracts run in the full application gate. Production capacity, third-party quality and an actual production upgrade need separate evidence.

## v3.58.0 — Business integration

[Phase 7](BUSINESS_CONTINUITY.md) adds scoped opportunity navigation, paged selection, accountable owner checks and
revision-bound enrollment handoffs. A manager can confirm a new inquiry with an existing guardian contact through
the original lead command. These changes do not grant additional commercial permissions or change accounting.
See [the lifecycle verification record](STUDENT_LIFECYCLE_V4.md) for the exact tested boundaries.

## v3.57.0 — Student reports and guardian engagement

Migration 159 adds reviewed, versioned reports with six templates. Staff verify each guardian device for one specific version. The portal supports printing, acknowledgement and feedback. A reviewer can create a normal student task. The separate AI drafting purpose is off by default. See [Student reports](STUDENT_REPORTS.md).

## v3.56.0 — Student intelligence

Six opt-in analyses use approved, pseudonymous education evidence and the existing AI Gateway. Staff can verify sources and continue in the task, goal, academic review and intervention editors. Each student, provider version and purpose needs separate approval. See [Student intelligence](STUDENT_AI_INTELLIGENCE.md).

## v3.55.0 — Student lifecycle actions

Staff can filter authorized student work by responsibility, business day and source, open the specific record and complete linked CRM tasks. [Student actions](STUDENT_LIFECYCLE_ACTIONS.md) and Student 360 share one read model. Only the source workflow confirms the result.

## v3.54.0 — Student Success service reviews and handover

Staff can review evidence, assess a goal, record a visit and assign follow-up tasks in a support case. Migration 156 records decisions about open work at pause, resumption and closure. Acknowledged handovers link authorized staff and cases across education stages while retaining the original records. See [Student Success](STUDENT_SUCCESS_ARCHITECTURE.md).

## v3.53.0 — Education journey continuity

Continue work from an enrollment, application, visa attempt or confirmed school entry. Staff can create and revisit Admissions milestones in context, link an existing academic placement, reuse a support case and manage a transfer across enrollments. Migration 155 preserves target changes and checks the referenced versions. See [Student progress tracking](STUDENT_PROGRESS_TRACKING.md).

## v3.52.0 — Academic development

Students → Academic supports historical results, comparable exam series, learning plans, staff reviews and follow-up tasks. Migration 154 preserves assessment revisions, connects existing Student Support records and extends privacy export and erasure. See [Student Lifecycle V4.0](STUDENT_LIFECYCLE_V4.md).

## v3.51.4 — Academic placement history

Migration 153 makes academic placements revision-aware and adds an authorized, receipt-backed edit command with a change reference. School episodes record leave, withdrawal, transfer out, graduation and planned cancellation. Annual progression preserves simultaneous placements without copying planned schooling into the new academic year. [Student Lifecycle V4.0](STUDENT_LIFECYCLE_V4.md#phase-2-学籍经历)

## v3.51.3 — Student lifecycle overview

Student details present current academic placements, dated follow-ups, active programs and the education and service timeline. Migration 152 adds read-only projections under the caller's existing row policies. Progress editors use scoped search and pagination for enrollments, applications, entry and visa evidence. [V4.0 audit and roadmap](STUDENT_LIFECYCLE_V4.md)

## v3.51.2 — AI workspace and recommended prompts

AI management uses the shared keyboard-accessible tabs and CRM theme. The six supported routes have built-in guidance templates. New route forms select the versioned template and bounded limits. Existing route selections and authorization gates retain their current semantics. [AI administration](AI_PLATFORM_ADMIN.md)

## v3.51.1 — Development task closeout

Task closeout includes timely cleanup of verified disposable files and development resources. The repository instructions specify ownership checks, preservation of required evidence and separate reporting of host and Docker reclamation.

## v3.51.0 — AI Platform Foundation

The first AI Integration phase introduces workspace configuration, four provider protocol adapters, model and prompt versions, budget admission and settlement, and individually reviewed drafts. The legacy rule-based suggestion center keeps its original history. The [AI Integration matrix](AI_INTEGRATION_MATRIX.md) tracks later business phases.

## v3.50.1 — PostgreSQL smoke test

The smoke test verifies appointment readback through the calendar view, denial of direct request-key reads by the application role, and a single stored appointment after replay and payload conflict.

## v3.50.0 — Multiple appointment relations and enrollment linking

Migration 149 moves appointment associations into typed workspace links, preserving legacy receipts and invitation history. Migration 150 adds atomic contract enrollment batches using the existing link command. [Business relation cardinality](BUSINESS_RELATION_CARDINALITY.md)

## v3.49.2 — Input field readability

The schedule channel retains its suggestions and accepts custom text. Date and password fields reserve space for their buttons, and personal settings display email verification below the field. Browser checks measure text clearance and exercise typing, focus and form submission where applicable.

## v3.49.1 — Shared date pickers

The shared date field preserves its existing form values. Contract terms, cohort dates and selected filters use the range control. The two-month schedule can jump directly to a year and month. [Date control conventions](CRM_UI_DESIGN_SYSTEM.md#日期控件)

## v3.49.0 — Student progress tracking

Migration 148 adds scoped tracking for visa attempts, confirmed school entry and transfers between attendance episodes. The reminder worker creates CRM tasks from configured dates and retains completed task history. The academic correction actions share the student selector control row. [Business and verification contract](STUDENT_PROGRESS_TRACKING.md)

## v3.48.13 — Email Worker dependency security

The email delivery Worker resolves Miniflare's `ws` dependency to `8.23.1` for CVE-2026-140009. The dependency contract verifies the scoped override and the installed version in the lockfile.

## v3.48.12 — Student identity and recycle lifecycle

Migration 147 applies the Student and Contact lifecycle checks before normal reads and progression writes. Recovery resolves authorized names, preserves prior student placement status and requires a live Contact before restoring a Student. The academic correction and record action menus use verified identifiers and support direct keyboard navigation. [Operator procedure](STUDENT_IDENTITY_LIFECYCLE.md)

## v3.48.11 — Backup admission

The Bash release runs backup-state in the backup service and preserves the exact-file restore
command. Admission distinguishes container failures and invalid evidence from storage and capacity
problems. Only a valid capacity report and a successful command permit the release to proceed.

## v3.48.10 — Docker build reliability

BuildKit shares one persistent npm download cache across the pinned toolchain, development
install and independent production install. The Linux runtime images use the locked production
tree and its native install hooks. Docker retains the actual release metadata in the application
and Operations images. The Dockerfile uses the builder's bundled frontend. Before backup and
migration, each stage can retry identified temporary registry failures twice within its time limit.
The terminal shows the reason, exit code, elapsed time, attempt count and private log path.

## v3.48.9 — Backup protection and maintenance preflight

Backup protection is reconciled from completed requests and exact restore evidence while holding
the shared release locks. The PostgreSQL preflight checks one upgrade or two Collation repair
slots before quiescing the app. The [backup runbook](BACKUP_RESTORE.md) covers v3.48.8 adoption.
The noninteractive Turnstile and Siteverify wait is five seconds, with interactive challenges
continuing under the provider's interaction timeout.

## v3.48.8 — Local encrypted backups

Local mode publishes encrypted database and optional matching objects as one managed set. A
reviewed one-time transition uses the candidate Operations image for the pre-release backup.
PostgreSQL maintenance still requires exact full restore checks. See the
[backup runbook](BACKUP_RESTORE.md) for storage, retention and recovery.

## v3.48.7 — Sign-in and release maintenance

- Security Center shows the three security overview cards above the CAPTCHA policy and audit
  history. The policy retains its authenticated save and audit path. Turnstile uses the runtime
  public site key, with self-hosted ALTCHA available when the policy or provider calls for it.
- The PostgreSQL maintenance entrypoints diagnose collation drift and support a separately
  authorized repair. Upgrade checks run before application downtime. Local and CI initialization
  use PostgreSQL 18.7 Trixie with UTF8 and the libc `en_US.utf8` locale.
- Accepted releases trigger bounded cleanup within CRM's Rootless Docker and dedicated BuildKit.
  See the [production runbook](PRODUCTION_BASH_RELEASE.md) for maintenance and recovery.

## v3.48.6 — CRM UI design system

Workspace pages share Professional Teal tokens, page headers, controls, and data states. Record
details use their own identity header. The dashboard, Action Center, and student directory have
responsive layouts for narrow screens. See the [CRM UI design system](CRM_UI_DESIGN_SYSTEM.md).

## v3.48.5 — Bash deployment and PostgreSQL maintenance

The Bash release uses a terminal-safe Docker wrapper and reports build and publishing progress.
The operator can verify the running PostgreSQL version and upgrade an existing 18.x data volume
after verifying an encrypted backup. See the [production runbook](PRODUCTION_BASH_RELEASE.md).

## v3.48.4 — Deployment V2 retirement

The V2 experiments and CI validation have been removed from the current tree. Production releases
use the [Bash release entrypoint and runbook](PRODUCTION_BASH_RELEASE.md).

## v3.48.3 — Bash production releases

The release entrypoint fast-forwards under the existing CRM locks and builds verified images with
the dedicated Rootless builder. An encrypted backup precedes forward migration. Schema, running
image IDs, application readiness, and HTTPS are checked before the release receipt is accepted.
See the [adoption and recovery commands](PRODUCTION_BASH_RELEASE.md).

## v3.48.2 — V1 Node LTS transition

The one-time `adopt-runtime` operation admits the audited v3.47.0 source after administrator
installation of the pinned host runtime and target maintenance bundle. Both planning and approval
hold the existing three kernel locks. Approval binds the frozen target SHA to the inspected
accepted runtime and deployment state. The normal V1 deployment command follows source adoption.
See the [transition runbook](LUMINA_V3481_NODE_LTS_TRANSITION.md).

## v3.48.1 — Deployment CI runtime compatibility

The primary CI and V1 validation workflows provision Node 24.22.1 for the archived Bootstrap test.
The application and CI runner use the `.nvmrc` pin. Cross-commit tests verify compatible handoffs
with full and shallow Git history and rejection in both directions for incompatible runtimes.

## v3.48.0 — Individual sales and trade payment follow-through

Individual Leads and Opportunities use Contact as the purchaser. Quote and Contract retain that
basis through acceptance and conversion. Trade Payment records may link a visible actual payer
independently of the contract buyer, with receipt recovery and matching reconciliation read-back.
The update also aligns the application and deployment tooling with the Node.js 26 LTS pin.
See the [product audit](GLOBAL_PRODUCT_AUDIT_VNEXT.md) and [repair plan](GLOBAL_PRODUCT_REPAIR_PLAN_VNEXT.md).

## v3.47.0 — Privacy review and calendar collaboration

Privacy requests now use atomic command receipts, stale-review detection, complete filters and
explicit accepted/executing states. Completed appointments remain stored and can be displayed for
one week, one month, three months, six months or one year. Internal member invitations reuse
existing reminders and in-app notifications, with recipient read-only access and relation labels.
See [release notes](RELEASE_V3.47.0.md) and [verification](V347_VERIFICATION.md).

## v3.46.0 — Trustworthy personal settings and device review

Independent security/privacy access, validated settings/MFA/device reads, explicit recovery and
serialized device actions are implemented. Session and trusted-device revocation expose separate
outcomes. Custom quiet hours preserve arbitrary intervals and security-channel policy. Account
preview and save feedback separate preference acceptance, verification delivery and local display.
No schema migration, new service or production infrastructure is required. V2 remains paused.
See [audit](FIRST_PRINCIPLES_AUDIT_V346.md), [plan](FIRST_PRINCIPLES_PLAN_V346.md),
[release notes](RELEASE_V3.46.0.md) and [verification](V346_VERIFICATION.md).

## v3.45.0 — Discovery coverage and schedule creation

Bounded federated record search reuses existing RLS queries with independent source outcomes,
fair suggestions, capability-scoped type focus, page-only navigation and explicit recovery.
Contract/product/quote links preserve the intended read context. RPC array transport distinguishes
JSON/JSONB from native PostgreSQL arrays, fixing attendee creation without changing receipt or
delivery semantics. Single native date/time pickers support compact HHmm/MMDD entry and strict
calendar validation. No production infrastructure or schema migration is added. V2 remains paused.
See [audit](FIRST_PRINCIPLES_AUDIT_V345.md), [plan](FIRST_PRINCIPLES_PLAN_V345.md),
and [verification](V345_VERIFICATION.md).

## v3.44.0 — Approval review integrity and complete history

Migration 141 adds an invoker approval projection, snapshot-bound decision receipts and unexpired
RLS pending counts. Independent workspace state, exact-request recovery, correct type/deadline/
execution labels and shareable scopes are implemented. Existing revenue/custody authority and
business functions remain authoritative. See [audit](FIRST_PRINCIPLES_AUDIT_V344.md),
[plan](FIRST_PRINCIPLES_PLAN_V344.md) and [verification](V344_VERIFICATION.md).

## v3.43.0 — Communication command recovery and inbox triage

Migration 140 adds filtered authorized inbox reads, exact-request receipts and guarded redelivery.
The workspace has independent read recovery, role-aware controls, conversation-specific memory
drafts, shareable URL views and explicit accepted/unknown outcomes. See
[audit](FIRST_PRINCIPLES_AUDIT_V343.md), [plan](FIRST_PRINCIPLES_PLAN_V343.md)
and [verification](V343_VERIFICATION.md).

## v3.42.0 — Recovery identity and complete archived-record views

Migration 139 provides authorized global recovery queries and archive-token-bound restoration
receipts. Complete pagination, URL triage views, consistent cleanup metadata, read recovery and
explicit uncertain-request confirmation are implemented. See [audit](FIRST_PRINCIPLES_AUDIT_V342.md),
[plan](FIRST_PRINCIPLES_PLAN_V342.md) and [verification](V342_VERIFICATION.md).

## v3.41.0 — Task command integrity and notification recovery

Migration 138 advances task revisions for all updates and adds atomic, version-aware completion
with request receipts. Dashboard/queue recovery, shareable queue views and permission-aligned
notification controls are implemented. See [audit](FIRST_PRINCIPLES_AUDIT_V341.md),
[plan](FIRST_PRINCIPLES_PLAN_V341.md) and [verification](V341_VERIFICATION.md).

## v3.40.0 — Quality governance and current stable dependencies

Migration 137 adds quality finding/rule revisions and atomic receipt-bound commands. Triage URL
filters, active/history boundaries, independent optional reads and explicit mutation/refresh recovery
are implemented. All three dependency projects and Node/npm/CI/Docker pins are refreshed to stable
versions with LTS preference. See [audit](FIRST_PRINCIPLES_AUDIT_V340.md),
[plan](FIRST_PRINCIPLES_PLAN_V340.md), [dependencies](DEPENDENCY_REFRESH_V340.md)
and [verification](V340_VERIFICATION.md).

## v3.39.0 — Calendar lifecycle and export recovery

Forward migration 136 adds atomic appointment action receipts, version/state checks and audit,
and closes legacy staff mutation paths. Calendar exact-request recovery, selected-day agenda,
explicit read recovery and supported relation lookups are implemented. Export refresh, page
correction, expiry-aware eligibility and API validation preserve the existing access boundaries.
See [audit](FIRST_PRINCIPLES_AUDIT_V339.md), [plan](FIRST_PRINCIPLES_PLAN_V339.md)
and [verification](V339_VERIFICATION.md).

## v3.38.0 — Reliable work discovery

Action-center source isolation, incomplete-data states, category/priority URL filters, RLS-scoped
approval counts and personal routes, permission-aligned dashboard entries and archived lookup
predicates are implemented. No schema migration or automatic business mutation is introduced.
See [audit](FIRST_PRINCIPLES_AUDIT_V338.md), [plan](FIRST_PRINCIPLES_PLAN_V338.md)
and [verification](V338_VERIFICATION.md).

## v3.37.7 — Deployment control-plane recovery

Bootstrap classifications and request attempts, conservative schema compatibility guards,
bounded public readiness, explicit candidate acceptance continuation, terminal archive
reconciliation, Node preflights and read-only Tunnel diagnostics are implemented.
No application schema migration or production service change is included.
See [release notes](RELEASE_V3.37.7.md) and [repair plan](DEPLOYMENT_RELIABILITY_PLAN.md).

## v3.37.6 — Onboarding, history and personal governance

Migrations 134–135 separate historical audit references from live deletion
dependencies, exclude pending onboarding from reporting and new assignments,
and add scoped personal recycle/approval boundaries. See
[release notes](RELEASE_V3.37.6.md).

## v3.37.5 — Toolchain security

Vite 8.3.5 replaces the vulnerable 8.3.2 build dependency. PostCSS is pinned to
8.5.30, matching Vite's declared minimum. Security regression checks cover the
manifest and every corresponding lockfile entry; CI still audits all three
projects at the moderate threshold. See [release notes](RELEASE_V3.37.5.md).

## v3.37.4 — Legacy identity history and removal diagnostics

Forward migration 133 retains de-identified account references for completed
legacy identity changes and repairs. Unresolved operations still block removal;
retained operations cannot be replayed after removal. Business-reference blockers
have categorized explanations. See [release notes](RELEASE_V3.37.4.md).

## v3.37.3 — Staff removal and branded authentication email

Staff with reporting configuration but no business references can be removed
without deleting immutable history. Removed identities stay outside reporting and
cannot acquire new assignments. Staff editor cards regain internal spacing.
Email templates include the white-background logo and canonical Ewaya branding,
with provider timing and aligned delivery timeouts.

See [release notes](RELEASE_V3.37.3.md).

## v3.37.2 — White-background website and shortcut icons

Active brand images have opaque white backgrounds. A real multi-size favicon,
192/512-pixel website icons and a site manifest support bookmarks and homepage
shortcuts. Versioned icon URLs help refresh cached artwork; the upper-left
education wordmark is retained.

See [release notes](RELEASE_V3.37.2.md).

## v3.37.1 — Application brand icons

Browser favicons, the Apple touch icon and link-sharing previews use the supplied
text-free brand symbol. The existing upper-left education wordmark is preserved.

See [release notes](RELEASE_V3.37.1.md).

## v3.37.0 — Reliable task queues and complete saved views

Task completion now requires returned-row evidence. A searchable, paginated priority queue offers
reporting-timezone due-today filters, action-center deep links and cancellable refresh recovery.
New saved views restore detailed filters while legacy views retain their documented behavior.
Students and Performance launchers follow canonical navigation and role capabilities.

See [audit](FIRST_PRINCIPLES_AUDIT_V337.md), [plan](FIRST_PRINCIPLES_PLAN_V337.md)
and [release notes](RELEASE_V3.37.0.md).

## v3.36.0 — Email, staff lifecycle and sales scope

All delivery templates share a bilingual ewaya email layout. Administrators can remove
unused accounts through dependency-checked, audited cleanup while business identities
remain protected. New Finance, Operations, Academic and Customer Success profiles stay
separate from business functions and explicit sales-reporting eligibility. Approved
historical scopes and company financial facts remain intact.

See [release notes](RELEASE_V3.36.0.md).

The schema/auth CI follow-up adds forward migration 131 and a disposable reproduction
of the exact schema and auth/RLS checks. See [repair verification](SCHEMA_AUTH_RLS_CI_REPAIR.md).

## v3.35.3 — Staff account creation repair

Sales staff must select an active team before submission, with bilingual field errors
for missing or stale teams. A forward-only migration adds explicit system RLS support
for queued staff invitations. Accounts and encrypted invitations commit atomically;
invitation delivery remains asynchronous, and authentication email retains the v3.35.2 contract.

See [release notes](RELEASE_V3.35.3.md).

## v3.35.2 — Authentication email runtime contract

Web startup and readiness require authentication-email webhook configuration. Deployment
preflight verifies identical Web/Worker values before build or switch. Business communication
remains asynchronous. Website and email display text use ewaya; internal identifiers stay compatible.

See [release notes](RELEASE_V3.35.2.md).

## v3.35.1 — Follow-up input and workspace refinements

Next-action fields offer bilingual suggestions alongside editable text, preserving existing
content and canonical storage. Revenue headings avoid duplicate icons; communication tabs
match the workspace icon. Student placement correction uses a compact responsive layout.
No database, authorization or financial-semantic changes.

See [release notes](RELEASE_V3.35.1.md).

## v3.35.0 — Unified workspaces and purchaser clarity

Every authenticated navigation destination has a semantic icon. Workspace headings,
section markers, tabs and summaries share a responsive, domain-colored visual system.
Student support adds accessible trend/distribution charts; finance separates personal
purchasers from institutions and their representatives, with per-currency settlement charts.
Personal purchases use quote-to-contract conversion; student filters remain student-only.
Financial recognition and commission accounting semantics are unchanged.

See [release notes](RELEASE_V3.35.0.md).

## v3.34.0 — Workspace density, workflows and Contact access

Compact activity timelines, Lead rows, Revenue empty states and agreement sections reduce
scrolling. Workflow templates use an ordered navigator with one selected step editor.
Contact visibility follows ownership, explicit sharing and the same-department reporting chain;
communication consent remains independent. Families create independent parent/guardian people
atomically. Staff role changes use guarded, audited commands with exact-request recovery.
Revenue and Commission accounting semantics remain unchanged.
See [release notes](RELEASE_V3.34.0.md) and [verification](V334_VERIFICATION.md).

## v3.33.0 — Operational identity, usability and recovery

Students and family members can be created in their own workspaces. New native business numbers
are allocated atomically, while historical and explicit imported identifiers remain compatible.
Bilingual import headers, two editable admissions presets and product draft copying reduce setup.
Archived institutions no longer inflate the actionable opportunity Pipeline. Management charts and
empty-channel overview handling, shared navigation/pagination and clearer operational sections
improve daily work. Exact-request recovery and safe report diagnostics clarify failure recovery.
No Revenue accounting rules or automatic posting behavior change.
See [release notes](RELEASE_V3.33.0.md), [audit](FIRST_PRINCIPLES_AUDIT_V333.md),
[plan](FIRST_PRINCIPLES_PLAN_V333.md) and [verification](V333_VERIFICATION.md).

## v3.32.0 — Revenue Foundation

Revenue policies and accepted service bindings connect reviewed fulfillment evidence to deterministic
candidates, independent review and manual posting. Immutable Revenue facts retain append-only
corrections. Cash custody/application remains separate from earned Revenue. The Finance Revenue
workspace and Contract tab expose governed actions and historical lineage with per-currency amounts.
Initial entity/authority provisioning remains controlled; no historical transactions are recognized
automatically. General ledger, tax, accounting FX, provider AP and attribution remain out of scope.
See [release notes](RELEASE_V3.32.0.md) and
[integrated verification](REVENUE_R5G_INTEGRATED_CLOSURE.md).

## v3.31.0 — Reliable operation recovery and directory context

The first-principles audit closes ambiguous network-error handling across five mutation consumers,
separates save acceptance from refresh failure, adds deletion reload/review recovery, and preserves
advanced directory scope in URLs. Shared selection/menu keyboard behavior and CI coverage improve.
No server mutation, domain ownership, permission, migration or Revenue change is introduced.
See [audit](FIRST_PRINCIPLES_AUDIT_V331.md), [implementation plan](FIRST_PRINCIPLES_PLAN_V331.md),
[release notes](RELEASE_V3.31.0.md) and [verification](V331_VERIFICATION.md).

## v3.30.0 — Core workspace presentation and interaction cleanup

Organization Overview, Channels & Outreach, Contact Overview and Student Overview compose existing
authorized facts into a main column and context rail. Single identity headers, concise related-record
tables, content-sized empty states, shared semantic icons and mobile disclosure clarify daily work.
Customer communications is primary; the family portal remains an internal communications feature.
Product deletion stays in More, academic correction shows current Student placement, and Imports keep
one mounted accessible tab control during content switching. Canonical APIs, mutation receipts,
revision guards, permissions and bilingual Activity inputs remain unchanged. No migration or Revenue
implementation is added. See [release notes](RELEASE_V3.30.0.md) and
[verification](UI_WORKSPACE_REDESIGN.md).

## v3.29.0 — Operational deletion and compact workspaces

The follow-up closes missing cleanup paths and timestamp precision conflicts, consolidates responsive filters across daily workspaces, adds direct searchable academic correction, and refines commission/channel/import presentation. Migration 114 adds recoverable storage and canonical deletion guards; prior SQL remains unchanged. Revenue is excluded. See [audit](UX_OPERATIONS_AUDIT.md), [plan](UX_OPERATIONS_REPAIR_PLAN.md), [release](RELEASE_V3.29.0.md) and [verification](V329_OPERATIONS_VERIFICATION.md).

## v3.28.1 — Shared-navigation CI contract correction

The workspace-settings regression now checks the canonical navigation destination instead of
requiring its definition inside AppShell. It verifies the existing admin.access capability,
ADMIN/SUPER_ADMIN role restriction and visibility for all six staff roles. Existing route AAL2
and trusted-origin assertions remain. No application, dependency, migration or Revenue change
is introduced. See [patch notes](RELEASE_V3.28.1.md).

## v3.28.0 — Product UX architecture and workflow experience

Seven stable product spaces, query-aware Student/Family navigation and shared responsive primitives
organize the application around tasks and context. Management prioritizes attention, period changes
and canonical facts. Student/Household and Organization Account workspaces compose related domains
without merging ownership. Lead Queue and Dashboard emphasize next actions and today's work.
Contracts retain selected context; Products, Imports and Data Quality receive bounded presentation
and accessibility improvements. No migration, Revenue implementation or new domain ownership is added.

See [UX architecture](UX_ARCHITECTURE_V328.md), [implementation plan](UX_IMPLEMENTATION_PLAN_V328.md),
[release notes](RELEASE_V3.28.0.md) and [release closure](V328_RELEASE_CLOSURE.md).
This is an uncommitted release candidate; Git checkpoint and deployment require separate authorization.

## v3.27.0 — Daily workflow and interaction reliability

The [product audit](PRODUCT_WORKFLOW_AUDIT_V327.md) and [execution plan](PRODUCT_WORKFLOW_PLAN_V327.md)
cover shared dialog safety, contextual enrollment, filter recovery, business navigation, optional
read isolation and financial-label accuracy. No schema or Revenue implementation is added.
See [release notes](RELEASE_V3.27.0.md). Policy-dependent feature suggestions remain explicitly deferred.

## v3.26.0 — Business workflows and interface upgrade

Contextual organization contact and draft-contract editing, product catalog access, compact shared
filters, student-centered family navigation and participation views are implemented. Migration 113
adds authorized family search and automatic annual progression using the workspace timezone on
September 1; manual retention/acceleration corrections remain available. Revenue specifications
are separate uncommitted candidates, with no Revenue runtime in this release.

See [release notes](RELEASE_V3.26.0.md) and [repair plan](CRM_EXPERIENCE_REPAIR_PLAN.md).

## v3.25.3 — Public content privacy and CI publication hardening

Formal metadata is **3.25.3**. Current repository reports, archived acceptance data and contract
preview fixtures use neutral references and independently fictional values. Template residue guards
contain one-way digests and never echo a detected private value, including in Office metadata.
Public CI publication copies one fixed result summary; raw QA logs, screenshots and error bodies
remain private. Documentation-only changes also run the privacy contracts. Contract legal-body
publication is owner-authorized; both real v1 templates remain DRAFT. The owner separately approved
main-history sanitization and noreply metadata replacement, verified with unchanged final tree and
historical migration bytes. External historical copies still require follow-up. No Revenue implementation, migration or business mutation
change. See [patch notes](RELEASE_V3.25.3.md) and [privacy audit](PUBLIC_REPOSITORY_PRIVACY_AUDIT.md).

## v3.25.2 — Independent worker dependency audit repair

Formal metadata is **3.25.2**. The email delivery worker pins its transitive sharp dependency to
0.35.5 and verifies its native dependency lock entries. CI continues auditing the main application,
email worker and planning project independently. No audit threshold or workflow gate is relaxed.
See [patch notes](RELEASE_V3.25.2.md).

## v3.25.1 — Runtime packaging and CI contract repair

Formal metadata is **3.25.1**. The explicit application-stage allowlist includes all nine generated-job
privacy helpers. Recursive closure validation reports the complete missing set and enforces module
ownership; COPY fixture regressions cover all entrypoints, each helper omission and extraction threads.
The operations image explicitly inherits Node's libatomic system dependency and runs the same final
closure gate. The legacy import source contract checks both strict v2 field selection and legacy fallback.
No migration, npm dependency or business mutation changes. See [patch notes](RELEASE_V3.25.1.md).

## v3.25 — Data Import Operations release closure

Formal metadata is **3.25.0**. Typed field coverage, categorized v2 XLSX/CSV, strict zero-write
preflight, canonical row execution, authorized references, exact decimals and blank/clear semantics
extend the existing Import workspace. Five independent relationship resources and SET_V1 typed aliases
use bounded dependency-aware orchestration, revision/receipt guards, repair/resume and explicit partial
rollback. New private evidence has 30-day retention and Contact/Household/Student subject cleanup.
Migrations 111–112 are frozen; no 113, new CRM fields or external services are added. Historical legacy
evidence is not destructively purged. No automatic identity resolution, arbitrary reassignment, AI/OCR,
Revenue, Targets or Forecast. See [release notes](RELEASE_V3.25.0.md),
[architecture](IMPORT_OPERATIONS_ARCHITECTURE.md) and [closure evidence](V325_RELEASE_CLOSURE.md).
Historical records below retain their original versions and verdicts.

## v3.24.1 — Channel agreement name validation / CI patch

Formal metadata is **3.24.1**. The Channel agreement editor uses the existing shared bilingual-name
hint and combined validation, allowing either language while rejecting two blank names. The bounded
agreement Chromium fixture mocks the v3.24 document workspace reads and checks empty/single-language
validation. No workflow gate is weakened; no migration, schema, dependency or domain semantics change.
See [patch notes](RELEASE_V3.24.1.md). Historical release records below retain their original versions.

## v3.24 — Contract Operations release closure

**V324_RELEASE_READY — COMMIT READY**. Formal metadata is **3.24.0**.
Typed template/party/field contracts, APPROVED-only deterministic DOCX generation, source-aware immutable
evidence, existing leased jobs/private storage/download and uploaded DOCX/text-PDF extraction with
append-only human review form the candidate. Canonical CRM Apply is zero; generated/uploaded documents
never create signature, status, Payment/Refund or Commission facts. Real v1 templates remain DRAFT.
Frozen 109–110 preserve 106–108; no 111 or new business capability in closure.
See [release notes](RELEASE_V3.24.0.md), [architecture](CONTRACT_TEMPLATE_ARCHITECTURE.md) and
[release gates](V324_RELEASE_CLOSURE.md). The user authorized a Git checkpoint after verification;
push, deploy and Production access remain outside this task. Exact final Git evidence is recorded in
Git-ignored release verification. Historical release and phase entries below preserve their original versions.

## v3.23 — Management Intelligence release closure

**V323_RELEASE_READY — COMMIT READY**. Formal metadata is **3.23.0**.
Executive Overview, Operating Trends, equal-length previous
comparison, Product/Cohort filters, canonical drill-down and full Attention with finite decision
context form the release candidate. Management is a permission-filtered read model owning no
business facts or mutations. Frozen 106–108 are preserved; no 109 migration or new domain object.
See [release notes](RELEASE_V3.23.0.md), [metric and security contracts](MANAGEMENT_INTELLIGENCE_ARCHITECTURE.md)
and [final release gate results](V323_RELEASE_CLOSURE.md). Git publishing remains separately
authorized: no commit, push, deploy or Production access during this closure.

The historical Phase 1–3 entries below retain their original 3.22.0 development baselines.

## v3.23 Phase 3 — Management Attention and Decision Support

**V323_PHASE3_MANAGEMENT_ATTENTION_COMPLETE**. Formal version stays **3.22.0**.
Full Attention uses exact server pagination, stable sorting, current source predicates and
finite permission-filtered decision context. Overview and queue share the same read query;
source changes remove items naturally. Forward read-only 108 preserves frozen 106/107.
No persisted Alert, acknowledgement, assignment, Task, inference or Management mutation.
See [Attention contract](MANAGEMENT_INTELLIGENCE_ARCHITECTURE.md) and
[Phase 3 verification](V323_PHASE3_VERIFICATION.md). No commit, push, deploy or Production access.

## v3.23 Phase 2 — Operating Trends and Drill-down Consistency

**V323_PHASE2_OPERATING_TRENDS_COMPLETE**. Formal version remains **3.22.0**.
Six canonical domains support bounded business-date trends and equal adjacent previous
periods; currency values remain separate and snapshot metrics have no invented historical
deltas. Product/Cohort context and exact filtered canonical-list drill-downs retain source
permissions. The independent Phase 2 delta and opening Phase 1 snapshots are saved in
Git-ignored work evidence. No Targets, forecasts, Revenue Attribution, scores, AI or facts
were added. See [contracts](MANAGEMENT_INTELLIGENCE_ARCHITECTURE.md) and
[Phase 2 verification](V323_PHASE2_VERIFICATION.md). No commit, push, deploy or Production access.

## v3.23 Phase 1 — Management Intelligence foundation

**V323_PHASE1_MANAGEMENT_INTELLIGENCE_FOUNDATION_COMPLETE**. Formal version stays **3.22.0**.
Executive Overview in Reports aggregates six permission-filtered canonical domains, with
source-traceable Attention, distinct current/period metrics and separate currency amounts.
Read-only 106 extracts the existing contract Finance formulas for reuse; Channel and Student
Success Analytics are invoked directly. No management facts, Revenue, scores, targets,
forecasts, AI or persisted alerts are introduced. See the
[metric contract](MANAGEMENT_INTELLIGENCE_ARCHITECTURE.md) and
[Phase 1 verification](V323_PHASE1_VERIFICATION.md).

## v3.22 Student Success

**V322_RELEASE_READY — COMMIT READY**. All bounded release gates pass.

Enrollment-scoped Cases, Goals and real CRM Task relationships support independent delivery
operations. Actual Check-ins, append-only human Health Assessments, confirmed Risk Signals,
independent Interventions and explicit Outcomes retain separate canonical meanings. Read-only
Analytics uses visible Cases, current snapshots and business-date period activity with
Product/Cohort comparison and the explicit Goal attainment denominator. No automatic Health,
Risk or Outcome inference, whole-student Success Rate or numeric scoring is introduced.

Bounded Phase 4 release validation and candidate reconciliation are recorded in
[release closure](V322_RELEASE_CLOSURE.md). See [release notes](RELEASE_V3.22.0.md) and
[Student Success architecture](STUDENT_SUCCESS_ARCHITECTURE.md). Current release metadata
is 3.22.0; historical phase-development versions below remain unchanged. The candidate is
unstaged and uncommitted; no push, deploy or Production access.

## v3.21 Channel Commercial Management

**V321_RELEASE_READY**. All bounded release gates pass. The user authorized the local
v3.21.0 Git checkpoint after correcting the requested version. No Production access.

Phase 1–4 form a candidate combining Channel Intelligence/Decision Map, explicit Public
Lead assignment and activation, versioned agreements and immutable commission/settlement
records, plus read-only Channel Analytics. Current snapshots and period metrics remain
distinct. Tenant/subject/money permissions and privacy retention are preserved. No Revenue
Attribution, Channel Revenue/ROI or FX is inferred. The release checkpoint includes the
validated Phase 1–4 candidate; no push, deploy or Production access. Final gates are recorded in
[release closure](V321_RELEASE_CLOSURE.md), [release notes](RELEASE_V3.21.0.md) and
[Channel architecture](CHANNEL_COMMERCIAL_ARCHITECTURE.md).

Historical phase development evidence follows.

## v3.22 Phase 1 — Student Success development

Explicit Enrollment-scoped Success Cases, human-confirmed delivery status, outcome Goals,
existing CRM Task links and Case status history extend delivery operations. Academic
Records, Progression, Admissions, Finance and Channel Commission remain canonical and
independent. See [Student Success architecture](STUDENT_SUCCESS_ARCHITECTURE.md) and
[Phase 1 verification](V322_PHASE1_VERIFICATION.md). Current product version remains
3.21.0. Phase 1 remains the foundation for ongoing support.

## v3.22 Phase 2 — Student Success operations development

Occurred Check-ins, explicit append-only Health Assessments, manually confirmed Risk Signals
and independent Interventions extend Cases. Risk and Intervention lifecycle histories and
same-Case real CRM Task relationships preserve canonical facts. Health, Risk and support
states never synchronize implicitly. Permission-filtered projections, privacy cleanup and
five contextual quality rules extend the existing boundaries. See
[Phase 2 verification](V322_PHASE2_VERIFICATION.md) and
[Student Success architecture](STUDENT_SUCCESS_ARCHITECTURE.md). Version remains 3.21.0;
Outcomes, Success Analytics, automated workflows and AI remain deferred.

## v3.22 Phase 3 — Outcomes and Student Success Analytics development

Explicit retrospective Outcomes extend Enrollment-scoped Cases, optionally linked to a
same-Case Goal. Revision, retry, authorized voiding, privacy cleanup and minimal audit
preserve personal facts without duplicating academic or admissions records. Read-only
Analytics separates current snapshot and actual business-date activity, retains UNKNOWN
Health, and defines Goal attainment as Achieved / (Achieved + Not achieved). Hidden Cases
never contribute counts. No automatic Outcome, whole-student Success Rate or numeric score.
See [Phase 3 verification](V322_PHASE3_VERIFICATION.md) and
[Student Success architecture](STUDENT_SUCCESS_ARCHITECTURE.md). Version remains 3.21.0;
v3.22 release promotion remains a separate Phase 4 task.

## v3.21 Phase 3 development checkpoint

Versioned Channel Agreements and explicit fixed/net-collected Rules extend Organization
commercial operations. Eligibility reads canonical Enrollment Attribution and Finance;
shared contracts remain unallocated. Immutable commission earnings/refund reversals and
separate whole-entry, single-currency settlements preserve source history. Configuration,
money visibility and settlement permissions reuse existing capabilities. Privacy retains
financial records while clearing personal references. No customer Finance facts are copied
or rewritten. Version stays 3.20.0; no commit, push, deploy or Production access.
See [commission contract](V321_PHASE3_COMMISSION_CONTRACT.md),
[Channel architecture](CHANNEL_COMMERCIAL_ARCHITECTURE.md) and
[Phase 3 verification](V321_PHASE3_VERIFICATION.md).

## v3.21 Phase 2 development checkpoint

Public SCHOOL Lead Pool, atomic claim/release/reassign with assignment history,
reason-bearing partnership stage changes/history, and a permission-filtered Channel
Activation projection extend existing Lead/Organization/Education domains. Claim does
not qualify; Events and attributed Enrollments never implicitly advance partnership.
Automation reuses TASK/NOTIFICATION and contextual data-quality warnings reuse the
existing quality engine. Version remains 3.20.0; Phase 1 and Phase 2 remain separately
recoverable local deltas. See [Phase 2 funnel mapping](V321_PHASE2_FUNNEL_MAPPING.md),
[Channel architecture](CHANNEL_COMMERCIAL_ARCHITECTURE.md) and
[bounded verification](V321_PHASE2_VERIFICATION.md).
Channel Agreements, Commission, Revenue/ROI, Sales Targets, AI and automated research
remain deferred.

## v3.21 Phase 1 development checkpoint

Channel Account Intelligence & Decision Map is implemented on the committed v3.20.0 baseline.
Version remains 3.20.0. Organization commercial tiers/potential/strategy, school profile gaps,
school-level admissions outcomes, Contact intelligence and same-Organization relationships
reuse current master identities and access. Unknown values remain distinct from zero/D.
See [Channel architecture](CHANNEL_COMMERCIAL_ARCHITECTURE.md) and
[bounded Phase 1 verification](V321_PHASE1_VERIFICATION.md).
Phase 2 extends this foundation with Lead Pool and Channel Activation. Pipeline redesign,
Commission, channel revenue/ROI and AI remain future scope.

## v3.20.0 scope

Formal Enrollment 1:N Applications keep lifecycle status independent of decisions;
Application-linked Tasks preserve legacy generic checklist behavior. Enrollment-level
Milestones optionally bind a consistent Application and preserve operational history.
Versioned, human-configured sequential Workflows explicitly select Template + Version
and context. Real Tasks/Milestones remain canonical; finite checkpoints evaluate domain
facts. The timeline identifies APPLICATION, MILESTONE and WORKFLOW sources.

Existing Automation, Data Quality and Privacy domains support Admissions. Workspace,
owner/team, Enrollment and optional Application access remain enforced. Used template
versions are immutable; missing Application context fails atomically. No duplicate
Finance system, automatic Enrollment workflow start or Production workflow seed exists.
Legacy admission_journeys remains unchanged compatibility data without automatic sync.

See [v3.20 release notes](RELEASE_V3.20.0.md),
[release closure](V320_RELEASE_CLOSURE.md) and [Admissions architecture](ADMISSIONS_ARCHITECTURE.md).
Release verification passed on Node 26.10.0 / npm 12.2.0: clean npm ci, frozen
migrations 091–097, 66 domain tests plus 2 metadata tests, eight bounded local PostgreSQL
groups, typecheck, 67-file scoped lint, one production build and 22 affected Chromium
1243 groups (zh-CN/en, 1440/375). Browser components use mocked business APIs;
PostgreSQL separately verifies real RLS and transactions. Source is COMMIT READY.
Local evidence remains Git-ignored under work/v320-release and the affected-browser path.
No production access, push or deploy. Documents, Commission, Student Success, P&L,
Management Intelligence, AI, complex BPMN, Cohort default workflows and Finance checkpoints
remain deferred. Formal business template configuration requires business confirmation.

## Previous v3.19.0 scope

Phases 1–4 implement Product → Cohort → Enrollment, PRIMARY/ASSIST attribution, canonical
operational status history, Opportunity/Event/Quote cohort context and historical Contract links.
Operational support extends the existing Finance, Import, Data Quality and Automation domains.
Financial values are derived, grouped by currency; shared contracts remain unallocated and are
excluded from attributed Enrollment totals. No duplicate Finance system was created.

Release closure reconciled all four phase manifests and froze forward-only migrations 091–094.
Actual portable Node 26.10.0 / npm 12.2.0 passed clean npm ci without dependency changes,
72 targeted tests, five disposable PostgreSQL groups, typecheck, scoped lint, production build
and four affected Chromium 1243 phases (1440/375, Chinese/English). Browser tests use actual
components/production CSS with business API fixtures; database security/atomicity is tested
separately. Evidence remains ignored under work/v319-release and the affected-browser directory.
See [release notes](RELEASE_V3.19.0.md), [closure](V319_RELEASE_CLOSURE.md) and
[architecture](COHORT_ENROLLMENT_ARCHITECTURE.md). No production access, push or deploy.

Applications, Milestones, Visa/I-20 workflow, Workflow Templates, Commission, Student Success,
Product P&L, Management Intelligence and AI are deferred. They are not v3.19 features.

## Previous v3.18.2 scope

Worker heartbeat badges occupy the right column, centered against the adjacent text block.
Queue and Worker icon selectors exclude status badges, whose rounded backgrounds grow with
their text and retain horizontal padding. Template/bulk email is organized into numbered blue,
teal and amber sections for template/language, recipient selection, and preview/confirmation.
Recipient search, filters, selected-customer chips and pagination are grouped; template content
has a collapsible preview and the editor separates settings and Chinese/English content.
The draft lock and immutable batch/retry behavior remain in place.

Typecheck, scoped lint, 35 communication/UI regression tests and the final production build passed.
Chromium 1243 passed six Worker/queue checks (Chinese/English at 1440, 375 and 320 px) and four
email-layout checks (Chinese/English at 1440 and 375 px). The latter covers section colors, template
content/language, recipient filtering, bilingual editor cards, personalized previews, locked drafts,
immutable retries and new-batch reset. Screenshots were visually reviewed. Queue/worker metrics
and email API responses are fixtures; no emails were sent or database identities created.
Evidence remains Git-ignored under `work/browser-qa-chromium-1243/ui-v3182-workers/` and
`work/browser-qa-chromium-1243/ui-v3182-email/`, with v3.18.2 and the pre-commit worktree recorded.
The temporary QA server was stopped; no full browser matrix or database suite was run.

## Previous v3.18.1 scope

All three npm manifests and lockfiles, Node/npm pins, PostgreSQL/Node base images, GitHub Actions,
the Dockerfile frontend and the new BuildKit builder image are refreshed to stable releases as of
2026-10-03. Host-managed Docker/Caddy/cloudflared versions are documented in DEPLOYMENT.md; no
host packages or deployed services are changed by this repository update. Prisma remains at stable
7.10.0, with deepmerge-ts 8.0.2 and mysql2 3.24.5 overrides for its vulnerable indirect dependencies.

The local MIT-licensed braces fork bounds parsing and AST recursion to prevent CVE-2026-93687 stack
exhaustion, retaining normal glob/range behavior. Local file dependencies are packed with their child
dependencies and copied into both Docker dependency stages before installation. The now-unused
image-size shim is removed. CI's moderate audit gate remains enabled without advisory suppression.

TypeScript 7.0.2 supplies `tsc`; Microsoft's `@typescript/typescript6` 6.0.2 compatibility package
supplies the API required by typescript-eslint. The official ESLint compatibility wrapper restores
RuleContext APIs for the React/import/a11y plugins included by the current Next config.

Verification on portable Node 26.10.0 / npm 12.2.0: clean `npm ci`, TypeScript 7 typecheck,
ESLint 10 lint, one production build, 87 dependency/deployment/runtime tests, 185 Worker tests,
and 38 affected feature/rendering tests passed. All three npm audit reports contain zero
vulnerabilities; CI now audits all three lockfiles with its existing moderate threshold.
The fixed BuildKit image also passes focused deployment checks and missing/old/unpinned images
are rejected. No deployment or host-package installation was performed.

Production asset validation passed for 26 CSS/JS resources and five PNG assets. The QA fixture
scripts now discover CSS in nested static directories used by vinext 1.0. Chromium 1243 passed
desktop/mobile quality-rule and bulk-history checks on production CSS with mocked history data,
without sending emails or creating database identities. Evidence is Git-ignored under
`work/browser-qa-chromium-1243/dependency-upgrade/phases/ux-refinements/`; it records v3.18.1
and the pre-commit dirty worktree. The temporary QA server was stopped. Full database/browser
matrices and Docker image builds were not run; they remain optional deployment checks.

## Previous v3.18.0 scope

Customer communications adds a dedicated Bulk email tab, using existing durable per-recipient
message identities to show historical records and actual delivery states. Keyword search covers
subject, body, customer names and email; purpose and delivery-status filters combine with server-side
pagination. Each record links to its original conversation. Forward migration 090 adds a read-only
security-invoker query with workspace/member checks and existing table RLS; deployment must apply it.
Quality-rule cards use compact severity controls with blue/amber/red styling and an enabled/severity
row on desktop and mobile. Disabled rules use a muted card background.

Feature verification before the version bump: typecheck, scoped lint, 32 targeted Node tests,
production build and rollback-only PostgreSQL query checks passed. The database checks cover historical
bulk identity, literal keyword/body/email search, combined filters, pagination and explicit workspace/
authentication boundaries using the local migration role; they do not execute as crm_app. Chromium 1243
passed desktop/mobile component checks against production CSS, with the history API mocked and no
emails sent. Evidence remains Git-ignored under
`work/browser-qa-chromium-1243/quality-and-bulk-email/phases/ux-refinements/` and records the pre-bump
application version 3.17.0. No full browser matrix, database suite or production migration was run.

Focused regression commands: `npm run test:customer-email-history` and
`npm run test:customer-email-history:postgres` (local database, temporary transaction rolled back).
The temporary QA server and local database container were restored to their stopped states.

## Previous v3.17.0 scope

Family buyers now flow through quotes, contracts, renewal and financial reports.
Migrations 088–089 add typed purchasing constraints, invoker-scoped contract summaries,
family activity participation with serialized capacity checks, and student application checklists.
See FIRST_PRINCIPLES_AUDIT_2026-10-03.md and FIRST_PRINCIPLES_PLAN_2026-10-03.md for evidence and rollout boundaries.

## Previous v3.16.0 scope

v3.16.0 adds five structured education-business record types, a bilingual paged workspace,
customer/student contextual entry points, explicit organization classification and evidence-based
data-gap/deadline advice. Migration 087 preserves existing customer identities and adds composite
workspace references, RLS, atomic revision/idempotency guards, attribution consistency and privacy
export/deletion support. Unknown legacy values remain unfilled. No production migration, deployment,
external messaging or inferred admissions changes. [Audit](FIRST_PRINCIPLES_AUDIT_2026-10-02.md)
and [implementation/verification](FIRST_PRINCIPLES_PLAN_2026-10-02.md).

v3.15.0 replaces searchable recipient facets with a shared three-column structured selector.
Portal invitations add two bilingual presets, personal/public custom template storage, recipient
filtering from household membership and guardian relationships, record filters and copyable localized
invitation messages. Migration 086 isolates EMAIL/PORTAL template categories while retaining prior
ownership/public-administrator RLS and revision semantics. Original invitation creation/revocation
permissions, verified household email and token-digest boundaries remain unchanged. No automatic
sending or deployment. [Plan and verification](PORTAL_TEMPLATE_PLAN_2026-10-02.md).

v3.14.1 adds latest-result guards and draft locks to communications, immutable batch attempts and
safe retries after unknown queue responses. Preview eligibility reuses authoritative consent and
privacy rules. Forward migration 085 adds template revisions, idempotent saves and soft archive;
personal templates stay owner-private, and only ADMIN/SUPER_ADMIN maintain workspace public templates.
Other send-capable members can use public templates or copy them personally. Existing templates remain
personal. No automated deployment or external sending. [Audit and plan](AUDIT_PLAN_2026-10-02_ROUND2.md).

v3.14.0 improves severity control sizing, worker status layout, select affordances and the schedule
page's double-month calendar. Avatar uploads are decoded, resized and stored as privately served WebP
thumbnails; the shell displays and updates the avatar without blocking navigation. Each of four import
resources has a complete supported-field blank/example template and a bilingual field guide.
Bulk email adds region/tag/type filters, bounded page selection, six bilingual presets, independent
message language and multiple personal custom templates with an editing dialog. Migration 084 creates
workspace/user-scoped template storage and an invoker-security recipient query. Existing origin checks,
consent/suppression, preview integrity and durable queue semantics remain unchanged. No external send
or automatic deployment. [UX plan and verification](UX_FIX_PLAN_2026-10-02.md).

v3.13.1 fixes customer goal date filtering, explicit customer API response minimization, archived
family-member handling and permission-aware follow-up editing. Follow-up drafts survive tab changes,
saves are guarded, and goals show remaining contacts and deadlines. Bulk-email retries keep preview
language and request identity. Automation confirms trigger-wide execution and accepts one action-title
language. Record edits refresh their matching customer panel; opportunity focus links use existing RLS.
No migration, provider integration or deployment behavior change. [Audit and plan](AUDIT_PLAN_2026-10-02.md).

v3.13.0 upgrades common UI styling to calm teal/slate, subject-specific customer details and
keyboard-accessible tabs. Schools show institution contacts, not family sections. Product deletion
is tucked inside More actions with confirmation; details show prices per currency. Suggestions and
automation share the final Operations entry with permission-filtered tabs and execution guidance.
No new schema or deployment changes. [UI audit and plan](UI_AUDIT_PLAN_2026-10-01.md).

v3.12.0 adds organization, customer and household follow-up goals/entries with rule-based advice;
existing relationship milestones remain authoritative. Customer/family panels, school aliases and
explicit contract links use forward migration 083 and existing workspace authorization. Family,
communication, performance, data-governance and report workspaces have capability-filtered tabs.
Template/bulk mail supports preview integrity, isolated recipients, per-recipient errors and durable
queue idempotency. The Worker offers optional authenticated HTTPS SMTP-relay adaptation; no
external accounts, relay service, OAuth or bidirectional mailbox sync are automatically configured.
Details: [customer operations audit and plan](AUDIT_CUSTOMER_OPERATIONS_2026-10-01.md) and
[email provider boundaries](CUSTOMER_EMAIL_PROVIDERS.md).

v3.11.1 repairs Docker verification input completeness by allowing only DEPLOYMENT.md and
IMPLEMENTATION_STATUS.md through the documentation exclusion. The release-metadata test still
reads real repository files and checks the current release. The CI workflow allowlist and Docker
runtime copies remain unchanged; regression assertions enforce both documentation boundaries.

v3.11.0 unifies centered editing dialogs, structured money/currency/date/tag controls and visual
receivable installments. Either Chinese or English names are accepted across editing APIs, with
display fallback and forward migration 082 for legacy database name constraints. CRM and education
version tokens accept PostgreSQL time offsets. Required markers and dynamic import repairs follow
the shared controls; CI now checks release metadata and lockfile alignment before installation.
Scoped verification is recorded in
[the form editor audit and plan](AUDIT_FORM_EDITORS_2026-10-01.md).

v3.10.1 repairs product editing with PostgreSQL offset timestamps and exact version precision,
separates successful writes from failed list refreshes, and supplies actionable mutation errors.
Administrators can move products into the recycle bin; super administrators can restore them.
Forward migration 081 preserves historical references, blocks stale product mutations and new
quotes using deleted products, and extends eligible recycle-bin cleanup. Product regressions,
isolated PostgreSQL 18.4 execution, typecheck, targeted lint, and application build passed.
Remote deployment and browser acceptance are pending. Details and verification evidence are in
[the product repair record](PRODUCT_MUTATION_REPAIR_2026-10-01.md).

Previous release implementation history follows.

v3.8.30 persists the remember-login choice on the server and aligns database expiry, refresh, and
Cookie lifetime with the 15-day administrator / 30-day staff absolute boundary. A compatibility
migration restores unrevoked remembered sessions that remain inside that boundary. The release
also updates fixed vulnerable dependency versions and replaces Vinext's vulnerable metadata-image
parser with a bounded common-format implementation that rejects ICNS/JXL/HEIF while preserving the
moderate-severity CI audit gate.
v3.8.29 moves management submenu links onto a same-tab document navigation boundary so cold route
loads do not depend on the client RSC transition that could leave the first click apparently inert.
A pinned Chromium regression verifies a new document, the exact target URL, and no additional tab.
v3.8.28 separates Docker Worker liveness, operational readiness, and production release acceptance.
Container health now fails only for process/runtime, schema, database, or required-heartbeat faults;
failed and stuck jobs remain visible as normal readiness and Operations degradation. The target
controller captures a sanitized pre-switch baseline and permits only a non-increasing failed-job
count, while always rejecting stuck work, missing/stale Workers, failed core checks, wrong images,
or target-version/commit drift. Recover uses the infrastructure contract without allowing an old
business failure to deadlock runtime reconciliation.
v3.8.27 separates internal staff-invitation delivery metadata from the external Email Delivery
Worker protocol. The Notification Outbox retains invitation reconciliation state and encrypted
credentials locally, decrypts only at delivery time, and emits exactly the seven fields accepted by
the strict `staff-account-created` template. A shared producer/consumer contract prevents schema
drift, while bounded allow-listed remote 4xx diagnostics avoid persisting arbitrary response text.
v3.8.26 replaces the self-mutating deployment runner with a stable bootstrap plus freshly spawned
target controller, adds target-commit TOCTOU evidence, and performs bounded Lumina-only BuildKit,
paired-image, deployment-history, and stale-env cleanup after application acceptance. It also fixes
the staff directory's 375px overflow, adds database-paginated lifecycle and role filters, completes
keyboard focus behavior for staff action menus, and enforces README release-version parity. v3.8.25
atomically archives terminal deployment requests before publishing the final controller
state, and reports archival faults as control-plane finalization failures without relabeling an
accepted application release. v3.8.24 makes the target runtime environment preflight self-contained in a dependency-free
authoritative core, with no host `tsx` or `node_modules` requirement and stable validator failure
classification. v3.8.23 restores the Notification Outbox runtime dependency in the minimal application image,
adds an in-image runtime-closure gate, and preserves safe Worker module-load diagnostics. v3.8.22
replaces the staff action `details/summary` control with a controlled menu and requires an
explicit confirmation dialog before any account status mutation. v3.8.21 added the missing
crm_system SELECT/INSERT/UPDATE RLS policies for durable staff invitation
deliveries without granting DELETE or direct crm_worker writes. v3.8.20 added target-checkout
runtime preflight, atomic Web/Worker release switching, automatic
two-service rollback and idempotent last-success recovery while retaining durable staff invitations,
safe invitation resend, role-specific session retention, and a non-destructive staff action menu.
It retains the production shared-host isolation, persistent first-install flow, complete email
Worker strict deployment configuration, and canonical rootless Docker/Buildx client namespace. It
switches communication email from synchronous Web-owned provider I/O to the dedicated leased
`COMMUNICATION_DELIVERY` processor over `communication_messages`. Web now only accepts durable
queue/requeue transitions; the Worker owns attempt-start, external delivery, fenced completion and
governed failure. Windows is
development-only and holds no production Worker
configuration or Cloudflare credentials; Ubuntu alone stores the server Env, performs the in-place
deployment, and verifies health. Public source does not identify the production Worker, Custom
Domain, CRM hostname, sender domain, webhook URL, route, or Cloudflare account.

The target remains the fixed `lumina-crm` Compose project on a server shared with HunterAI and
Temporal, but every Lumina Docker client now connects exclusively to a rootless daemon owned by
the `lumina-crm` host user. Cloudflare Tunnel is user-facing and reaches Caddy only at
`127.0.0.1:3211`; Caddy proxies accepted requests to Web at `127.0.0.1:3200`.

## Implemented repository assets

- version-controlled rootless Docker daemon configuration with a Lumina-only data root;
- exact rootless socket, security option, systemd cgroup, and data-root deployment gates;
- Docker-using systemd units that neither require the rootful daemon nor hide `/run/user`;
- non-root storage preparation/cleanup through the fixed root-owned maintenance program;
- bounded fixed-builder cache cleanup after acceptance, rootless and non-fatal, without global
  prune or accepted-image deletion;
- a built-ins-only stable deployment bootstrap that alone fetches/fast-forwards source, then starts
  a distinct target-controller PID with full-SHA handoff and pre-side-effect TOCTOU revalidation;
- target-controller post-acceptance cleanup that protects running/current/rollback/target/recent
  images, retains at least three complete app/operations pairs, applies history age-plus-count
  retention, and never prunes volumes, networks, containers, global images, or other projects;
- one owner-checked, non-symlink Docker configuration root shared by deploy, prepare, and cleanup,
  with fail-closed handling for the obsolete maintenance-local configuration path;
- a credential-free HTTP(S) Docker build proxy allowlist, fixed rootless BuildKit `network=host`,
  four exact driver environment options, value-free predefined build arguments, buildx-only
  subprocess environment, redaction, and marker network/proxy fingerprint drift detection;
- a minimal verification build context that keeps the documentation tree excluded while restoring
  the deployment contract consumed by containerized production-deploy tests;
- a target-checkout runtime-schema preflight plus metadata validation for fixed Compose secret sources, with host directory
  traversal restricted by `root:lumina-crm`/`0750` and container-readable regular files fixed at
  `root:lumina-crm`/`0644` for runtime UID/GID `10001:10001`;
- a Node-built-in-only target runtime contract shared by Web, Worker, and the pre-build deploy
  preflight, including feature groups, external-work budgets, and invitation-key independence;
- corrected Compose/rootless disk monitoring with strict threshold configuration;
- strict remote/local backup retention and paired encrypted database/object verification;
- CSRF-aware secure sign-out with pending, error, fallback redirect, and Chromium coverage;
- separate strict pre-authentication Origin and authenticated Session CSRF boundaries, resilient to
  stale Session Cookies without weakening cross-site rejection or authenticated mutations;
- explicit unavailable CAPTCHA configuration state instead of treating configuration failures as an
  administrator-disabled Turnstile policy;
- immediate stale-search clearing and finite, consistently clamped progress semantics;
- current Compose-only deployment core and contracts, without obsolete v3.6 release logic;
- minimal application image script/module set, excluding deploy, QA, and smoke controllers, with an
  in-image non-root runtime-closure gate;
- Tunnel/Caddy Host, public-readiness, forwarding-header, liveness, and rollback contracts;
- explicit `initialize` request mode with accepted-state gates, repeat-safe recovery, bootstrap
  credential boundaries, forward-only failure state, and first-release null rollback images;
- zero-runtime-dependency email adapter with fixed-time token verification, bounded JSON input,
  nine explicit escaped HTML/text templates, Resend idempotency, stable provider errors, and safe
  logs;
- a generic tracked Wrangler contract with `workers.dev` disabled, no route/name/production vars,
  Preview URLs disabled, two declared required secret binding names, and explicit full-sampling
  persisted invocation logs with traces disabled;
- a Linux-only Node production controller using the fixed root-owned Ubuntu Env contract, strict
  deployment from a complete mode-0600 temporary JSON, a mode-0700 owner-checked runtime directory,
  read-only Custom Domain ownership/set preflight, bounded sanitized Wrangler failure detail, and
  generic health acceptance;
- explicit separation between CRM application initialization and email Worker deployment;
- a containerized release-version contract that keeps package metadata, runtime `APP_VERSION`,
  health responses, and strict deployment acceptance aligned;
- distinct Worker-container and release-health contracts: queue failures never determine Docker
  liveness, normal readiness remains operationally strict, and release acceptance compares only
  sanitized aggregate counts against the immediately pre-switch baseline;
- Worker-only active consumption of CRM email delivery credentials, with Web template values
  retained solely for one-release rollback compatibility and no provider readiness probe;
- a dedicated communication delivery category with durable queue acceptance, distinct provider
  attempts, fenced leases/completion, bounded retry/time budget, conservative uncertainty handling,
  independent heartbeat/readiness and audited retry;
- synchronized application package, lockfile, runtime, README, and documentation version 3.8.30;
  the independently deployed Cloudflare Worker code, template allow-list, and metadata are unchanged;
- an explicit seven-field staff-account-created delivery projection that keeps invitation IDs,
  encrypted credentials, and future internal metadata inside CRM, plus a cross-package contract
  against the Email Worker template definition and bounded stable remote-error mapping;
- durable staff-account creation with transactional base audit, non-destructive ambiguous invitation
  handling, immediate pending-directory visibility, dialog closure, and explicit bilingual status.
- database-paginated staff lifecycle/role filters, a contained mobile staff-card layout, and complete
  keyboard focus behavior for staff action menus;
- correct nested-relation cardinality when a foreign-key column participates in a composite unique
  index, retaining arrays for one-to-many relations such as household members;

## Local verification recorded

| Check | Result |
| --- | --- |
| v3.8.30 remembered-session targeted contracts | Pass: 10/10, including server-owned persistence, 15/30-day role bounds, refresh continuity, and migration backfill guards |
| v3.8.30 dependency security contracts and online audit | Pass: 3/3; common metadata formats preserved, ICNS/JXL/HEIF rejected, `npm audit --audit-level=moderate` reports 0 vulnerabilities |
| v3.8.29 management submenu cold-navigation regression | Pass: same-tab document navigation, exact admin target, no additional tab; Chromium 149.0.7827.55 from revision 1228 |
| v3.8.28 Worker/release-health targeted contracts | Pass: 11/11, including Docker liveness separation, failed-job baseline matrix, recovery, rollback triggering, Operations visibility, evidence minimization, and cycle timing |
| v3.8.27 staff invitation delivery protocol contracts | Pass: 6/6, including exact CRM/Email Worker field-set parity, local metadata retention, bounded diagnostics, and log redaction |
| v3.8.26 staff directory targeted contracts | Pass: 9/9 |
| v3.8.26 deployment bootstrap/cleanup targeted contracts | Pass: 16/16, including real fresh-process 3.8.24→3.8.25 generation fixture and HunterAI isolation |
| Final `npm run typecheck:raw` | Pass |
| Final `npm run lint:raw` | Pass |
| Final `npm run test:contracts:raw` | Pass: 74 application contracts + 8 CAPTCHA contracts |
| `npm run db:migrations:verify` | Pass: 78 ordered checksum-managed migrations |
| Earlier v3.8.26 `npm run test:deploy` | Pass: 82/82 before the two-stage controller addition |
| Final production `npm run build` | Pass: 85 application/API routes |
| Final `ms-playwright/chromium-1228` staged matrix | Pass: 80 page/viewports, 10/10 stages, 0 errors, 0 warnings, QA identities 9/9 cleaned; Chromium 149.0.7827.55 from revision 1228 |
| Root `npm ci` (earlier v3.8.26 verification) | Pass: 566 packages installed; the current container build's registry audit summary differs and is recorded below |
| Communication delivery Phase 2 application contracts | Pass: 9/9, including queue-only Web ownership, attempt-start ordering, durable idempotency, fenced completion, provider classification, uncertainty, time budget, heartbeat/readiness, Operations and UI |
| Communication delivery Phase 1 migration | Pass: clean standard migration 76/76 through the Phase 2 switch; parent-069 representative QUEUED, FAILED, SENT, RECEIVED, and DELIVERED rows unchanged |
| Communication delivery Phase 1 SQL behavior | Pass: concurrent claim isolation, `SKIP LOCKED`, fencing, safe/uncertain lease recovery, provider receipts, bounded backoff/attempts, consent, recipient, grants, audited retry, and synchronous Web compatibility |
| Communication delivery Phase 2 SQL behavior | Pass: durable queue identity, duplicate idempotency, Worker claim/start/completion, independent heartbeat/readiness metrics, Operations queue exposure, and retained rollback grants |
| Verification image `docker build --target verification --output type=cacheonly .` | Pass: containerized build, contracts, and deploy tests completed with `docs/DEPLOYMENT.md` present |
| Final application image runtime smoke | Pass: final image runs as `10001:10001`; 29 local runtime modules resolved; invitation credential crypto module owner/read/import verified after the minimal application copy |
| Target runtime preflight without host dependencies | Pass: temporary target checkout contains no `node_modules` or `tsx`; complete Web/Worker contract validates from tracked Node-built-in-only modules |
| Isolated production Compose runtime | Pass: 76 migrations, Web/Worker health, communication heartbeat-aware readiness, stale-worker failure, PostgreSQL recovery, forward-schema rollback, volume preservation and cleanup |
| Email delivery Worker `npm ci` | Pass: install completed and 35 packages audited; npm reported 0 vulnerabilities |
| Email delivery Worker `npm test` | Pass: 61/61 |
| Email delivery Worker `npm run test:deployment` | Pass: 54/54, including Wrangler 4.102.0 no-upload strict dry-run, complete generated config parity, Custom Domain preflight, 0700/0600 owner/symlink contracts, cleanup, and bounded full-value output redaction |
| Email delivery Worker `npm run lint` | Pass |
| Windows production deployment rejection | Pass: `PRODUCTION_DEPLOY_REQUIRES_LINUX` before Env access or Wrangler |
| Initialize/first-install targeted deploy contracts | Pass: 26/26 |
| `npm run tunnel:test` | Pass: 9/9 Tunnel/Caddy contracts |
| Final `npm run test:deploy:raw` | Pass: 109/109 application-runtime/target-runtime/version/rootless Compose/two-stage deploy/release-health/cleanup/secret-source/finalization/BuildKit/Tunnel contracts |
| `npm run test:application-image:smoke` | Pass: application image loaded as `10001:10001`, Lumina ownership labels exact, runtime closure 29 modules |
| `npm run typecheck:raw` | Pass |
| `npm run lint:raw` | Pass |
| `npm run test:contracts:raw` | Pass: 68 application contracts + 8 CAPTCHA contracts |
| Tracked-tree production identifier / retired Env / deployment-command scans | Pass |
| `git diff --check` | Pass before release commit |

## Not performed / external release gates

No production SSH/deployment, Cloudflare Worker deployment, DNS, Cloudflare Tunnel, Caddy, systemd,
firewall, rootless daemon, or real production Docker resource changed. The full ten-phase local
Chromium matrix passed; no complete database suite, production image publication, real Resend
delivery, encrypted S3 lifecycle, Tunnel route, server reboot, or production recovery drill was run
in this scoped implementation.

The application image build completed, but its registry audit summary reported 4 high-severity
production-dependency findings and 6 high-severity full-development-tree findings. No automatic
`npm audit fix` or dependency mutation was attempted in this deployment-control task. A dedicated,
reviewed dependency remediation remains an external release gate.

The registry-backed `npm audit --omit=dev` was not run because approval policy rejected sending the
lockfile dependency tree to the external npm registry without separate explicit authorization.

Before production deployment, operators must provision non-overlapping subordinate UID/GID ranges,
the lingering rootless user service, cgroup v2 delegation, exact file ownership, real secrets,
independent object-store lifecycle, the Tunnel credential and DNS route, loopback Caddy
environment, and a real recovery exercise.
Any rootful Docker result is a release blocker; there is no fallback.
