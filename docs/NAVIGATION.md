# Navigation · v3.68.0

## v3.67.1 · [综合验收与启用条件](PHASE_10_INTEGRATED_ACCEPTANCE.md)

九组及产品管理七入口保持不变。服务端核实有效指派后才向对应运营岗位显示 /product-operations。执行人员进入本人消耗登记，不获得成本及经济性入口。

## v3.67.0 · [产品经济性](PRODUCT_ECONOMICS.md)

产品管理第七项为产品经济性 / Product Economics（`/product-economics`），入口使用 `revenue.configuration.view`。分析前显式选择报告主体、产品或批次、期间和币种。原有九个分组不变。

## v3.66.0 · [产品成本管理](PRODUCT_COST_MANAGEMENT.md)

产品成本管理使用 /product-costs，归入产品管理。入口沿用 revenue.configuration.view，实际操作另查主体授权及 AAL2。

## v3.64.0 · [产品设计与服务定义](PRODUCT_DESIGN_AND_SPECIFICATION.md)

产品详情通过 /products?view=design&focus=<产品> 进入服务设计，沿用产品与服务入口。

## v3.63.0 · Phase 10A

[产品战略与规划](PRODUCT_STRATEGY_AND_PLANNING.md)位于产品管理首项，仅对 catalog.manage 开放。

The nine groups follow the order below. The route registry keeps each page’s original role and capability checks. The shell groups only visible destinations and opens the first available tab in the listed order. Restricted children never fall through to a more general parent. Bookmarks retain their own URL and filters. Settings remain searchable and accessible from the account menu.

| Previous group | Current group | Entry and tab order | Routes in order |
|---|---|---|---|
| Work | My Work | My Workspace · Overview, Action Center, My Tasks | /dashboard · /action-center · /tasks |
| Work | My Work | Calendar (two-month view), Customer Communication | /calendar · /messages (also /notifications, /guardian-portal) |
| Administration | My Work | Approvals by role | /approvals or /admin/approvals |
| Operations & Governance | My Work | Intelligence & Automation · review, automation configuration | /ai · /automation |
| Relationships | Customer Relationships | Organizations, Contacts | /schools · /people |
| Student Services | Customer Relationships | Households | /households?tab=families |
| Commercial | Customer Relationships | Customer Intelligence · Overview, Research Projects, Customer Needs | /customer-research · /product-improvement |
| Commercial | Sales & Marketing | Leads, Opportunities, Channel Management, Growth & Attribution | /leads · /opportunities · /commissions?view=agreements · /growth |
| Student Services | Education Services | Students, Enrollments | /students (also /households except families) · /enrollments |
| Operations & Governance, Student Services | Education Services | Academic Affairs & Admissions · Admissions Workspace, Applications, Workflow Templates, Academic Years & Progression | /education-business · /applications · /workflow-templates · /progression |
| Student Services | Education Services | Student Success | /student-success |
| Commercial | Product Management | Product Strategy & Planning, Products & Services, Pricing & Bundles, Product Operations, Product Cost Management, Product Intelligence, Product Economics | /product-strategy · /products · /products?view=pricing · /product-operations · /product-costs · /products?view=performance · /product-economics |
| Commercial | Contracts & Finance | Contracts & Renewals, Quotes & Payments, Revenue Recognition, Commission & Settlement | /contracts · /finance · /finance/revenue · /commissions |
| Management | Business Intelligence | Management Intelligence, Channel Analytics, Sales Performance, Reports, Spending Analytics | /reports/executive · /reports/channels · /sales/performance (also /sales/allocation) · /reports · /analytics/consumption |
| Operations & Governance, Management | Data Governance | Data Management · Import, Export | /imports · /reports/exports |
| Operations & Governance | Data Governance | Data Quality · Quality Checks, Deduplication, Data Cleanup | /data-quality · /duplicates · /record-cleanup |
| Administration | Administration | Organization & Access · settings, users | /admin/workspace · /admin/users |
| Administration | Administration | System Operations · overview, workflow operations, AI | /admin · /admin/operations · /admin/ai |
| Administration, Operations & Governance | Administration | Security & Compliance · security, privacy requests | /admin/security · /privacy-requests |
| Administration | Administration | Recycle Bin by role | /recycle-bin or /admin/recycle-bin |
| Account | Profile menu | personal settings and security | /settings/profile · /settings/security |

The overview retains today’s task queue and its contextual link. The Action Center keeps its own suggestions. Only Tasks owns task execution. Channel Management opens the existing organization agreement editor under the same finance.view check. The original finance view keeps its agreement disclosure and ledger. Pricing brings bundles and exchange rates first and reuses the product list to choose a price history. Catalog changes still require their original permissions. Customer Needs remains within Customer Intelligence.

[Product Operations](PRODUCT_OPERATIONS.md) accepts catalog managers or explicitly scoped operators with AAL2. [Product Economics](PRODUCT_ECONOMICS.md) is the seventh product destination. Entity selection and analysis gates apply independently. The commission attribution policy is under Revenue, within an authorized entity.
