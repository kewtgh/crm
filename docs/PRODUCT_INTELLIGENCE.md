# Product Intelligence

## v3.67.0 · [产品经济性](PRODUCT_ECONOMICS.md)

产品管理中的经济性工作空间单独选择主体。沿用合同明确产品和全部有效参与独占判断。经营分析不直接发布贡献，招生量和确认入学不能充当同群体财务分母。

## v3.66.0 · [产品成本管理](PRODUCT_COST_MANAGEMENT.md)

成本按主体、币种和经营期间独立核实，不与原有经营指标自动合并。

## v3.65.0 · [产品运营](PRODUCT_OPERATIONS.md)

运营计划按相同口径查看报名及确认入学，不合并重叠期间。

## v3.64.0 · [产品设计与服务定义](PRODUCT_DESIGN_AND_SPECIFICATION.md)

产品详情按需进入服务设计，不在经营分析中重复读取历史定义。

## v3.63.0 · Phase 10A

[产品战略与规划](PRODUCT_STRATEGY_AND_PLANNING.md)产品详情提供规划入口，规划按产品链接至经营分析，不复制经营事实。

## Product improvement in v3.62.0

Open **Improvements** from Products, or **Need coverage** and **Improvements** inside a product detail.
Each entry filters the [improvement workspace](PRODUCT_IMPROVEMENT.md) and rechecks project and source access.
Coverage requires an explicit assessment of one product and one reviewed need version. No implicit coverage
comes from the project product list. Impact review uses the existing **created** metric for new enrollments.
It preserves the product and optional cohort selection, workspace dates and authority checks.
[Phase 9D](PHASE_9_INTEGRATED_ACCEPTANCE.md) covers one product, one cohort, one reporting entity
and the same period. Read the three drill targets independently. The revenue entry identifies the
contract. The accrual and guardian response identify the enrollment. A single required quote line
supplies the specified service reference. The receipt amount has no role in calculating that revenue.

## Research handoff in v3.61.0

Open [Customer Intelligence](CUSTOMER_RESEARCH.md) in the commercial workspace. Projects can
reference multiple existing products. Product links do not authorize CRM material, represent
customers or change financial attribution. Findings, segments and personas keep their project
scope. No research AI, demand taxonomy, improvement decisions or task automation in this increment.
The original domain checks were separate. See the integrated case above for the later joint result.

## Using the workspace in v3.60.1

Open **Products → Performance**. The default period is the last 30 workspace dates including
today. Enter a currency code, choose up to eight products and eight cohorts each, and apply
the filters. Empty selections include the authorized scope. Product selection changes clear the
cohort picker. Search by code or name and page through matches before selecting. A cohort
must belong to a selected product when both filters are set. Selecting the cohort dimension
also limits the facts to explicit cohort associations. The table then shows intake progress
and capacity. Dates may span up to 730 days between endpoints.

Select a comparison name to isolate that row. Select a metric or table value to open its
source list, then a record to open its existing detail. Return with browser Back. The analysis
URL carries the selection, dates, currency, dimension, metric and page numbers. The two
paginations are independent. Monthly bars also have printed values. The trend selector is
local to the current view. The product details link opens the existing editor with its own
permissions, lifecycle command and price history.

## Authority and counting

The workspace business timezone applies to closed timestamps, cash movements, enrollment
history, feedback and accruals. Dates are inclusive, with the next local midnight excluded.
School entry, outcome and accounting dates remain civil dates. Current business status is
read at request time, even when the selected reporting period is historical. Access, archival
and source corrections can change what is visible on a later read.

| Metric family | Source and scope | Unit, time and drill |
| --- | --- | --- |
| Open pipeline | Visible, live opportunities with a product and an accessible buyer. Cohort views require the matching opportunity cohort. | Current discovery, evaluation, hesitation and payment stages, one opportunity each. Open amount uses only the selected currency. Drill to Opportunity. |
| Decisions | Current WON and LOST opportunities with a recorded closed_at in the period. | Wins divided by wins plus losses. No rate without decisions. A reopened record does not preserve a historical win in this projection. No inferred lead funnel or demand count. |
| Quotes | Visible unarchived quotes explicitly linked to the product, and cohort when scoped. | Current count across currencies, one quote per ID. Drill to the quote in Finance. |
| Recruitment | Live Product → Cohort → accessible Enrollment. | Current enrollment rows include lead and interested states. Status distribution counts each row once. Distinct students count once per selected scope and can occur in several comparison rows. Drill to one enrollment per student. |
| Target and capacity | product_cohorts.target_enrollment and capacity. | Recruitment progress uses ACTIVE plus COMPLETED divided by target. Current use takes ACTIVE divided by capacity. Show the actual denominator, unknown targets remain unknown and a zero denominator has no percentage. Neither ratio enforces a limit. |
| Enrollment events | Creation uses created_at. A change requires non-null from_status and changed_at in the enrollment status history. | Count distinct enrollments entering ACTIVE, COMPLETED, WITHDRAWN or CANCELLED separately for the whole period and for each month. Repeat transitions can appear in multiple months. Drill to enrollment. |
| Entry | Confirmed MATRICULATION with actual_on on the visible enrollment. | Count confirmed entry episodes by actual date. Offers and registrations cannot substitute. Drill to enrollment. |
| Contracts and schedules | contract_finance_snapshot, explicit contract product and currency. All visible contract statuses. | Count one contract. Sum contract value once. Show scheduled amount, outstanding and overdue only from visible schedules. The last two use current settled balances and workspace business date. Drill to contract. |
| Cash | Same contracts, TRADE_RECEIPT in CONFIRMED or REFUNDED state. | Gross payment by paid_at. Paid refund by its own refunded_at even when payment is outside the period. Snapshot net uses collected, already net of refunds and inclusive of applied_cash. Cash application is shown separately as a component. Drill shows each movement and its contract. |
| Recognition | R5F recognized_revenue_facts under fact RLS and contract owner access, by business_date and selected currency. | Signed posted facts including adjustments. Display only for one visible reporting entity in the selected period and scope. Missing authority, no posted evidence or multiple entities cannot produce an assumed amount. No cash-to-revenue inference. |
| Channels | enrollment_attributions on visible enrollments. | Current primary and assisted counts each use distinct enrollment IDs. Primary source groups prefer organization, referral, event, campaign then contact when more than one reference describes the same attribution. Visible eligible schools and partners show separate primary and assisted counts, top ten by primary then assisted. Drill to enrollment. |
| Commission | Explicit enrollment on commission_accruals, eligible partner and channel commercial access. | Period signed net accruals by accrued_at, including reversals once. No allocation of contract-only or settlement values. Drill to enrollment. |
| Service | Student Success Case on a visible enrollment. | ACTIVE, COMPLETED or CLOSED counts by case. Planning and active cases with review dates through seven days ahead include overdue reviews. Current OPEN or MONITORING signals and ACTIVE interventions count records independently. Drill to case. |
| Goals and outcomes | Current Goal and recorded Outcome of these cases. | ACHIEVED divided by ACHIEVED plus NOT_ACHIEVED. No percentage for an empty denominator. Count RECORDED outcomes by occurred_on, including observations. No automatic success score. Drill to case. |
| Family feedback | Report manager with AAL2, visible recipient grant, report and feedback, matching student and explicit enrollment. | Count responses submitted during the period. Pending is the subset still unhandled. Drill to enrollment. No message body or private support notes are projected. |

### Financial boundaries

Product scope uses contract.product_id and counts each contract once, including those with no
enrollment link. Cohort scope requires an active link to a visible matching enrollment. The
existing contract_active_enrollment_count checks **all** active links after contract
authorization. An exclusive amount needs exactly one such link. Multiple links show a shared
contract, including when both are in the same cohort or other links are hidden. No shared
amounts enter the cohort schedule, collection or revenue totals. One contract can appear in
several cohort rows, but is counted once in the overall contract count. Do not sum rows.
No authoritative allocation is available. Ratios and chart widths are for presentation only.
Money aggregates use PostgreSQL numeric and travel as decimal strings. There is no currency
conversion, allocation, margin or ROI estimate.

The catalogue still uses all visible CONFIRMED payments explicitly linked to the product
and subtracts their refunded amounts, bounded below by zero per payment. Its per-currency
customer counts use distinct buyer tuples. Purchaser details show contracts and confirmed
spend, including payments without a product ID on those contracts. These three populations
can differ. Use the contract view for operational balances. Receivable schedules are distinct
from any difference between contract price and cash receipts.

### Access, availability and cost

- GET /api/product-performance uses the authenticated crm_app transaction, workspace timezone,
  current role and membership checks and invoker RLS. No caller-supplied role or workspace.
  Sales needs opportunities.view. Quotes and contract finance require contracts.view and
  finance.view. Limited finance roles without visible contracts do not receive assumed zeros.
  Education and cohort access need education.view. Channel attribution also requires sales
  visibility. Commercial accruals need management scope. Recognition needs its own capability
  plus posting-domain RLS. Report responses require report_manager and existing grant policies.
- Restricted domains are labeled or omitted. A dash means no reliable value or allocation,
  including absent schedules. A verified zero remains zero. Unreadable filters and restricted
  details fail closed. An unavailable query produces an error, never a fabricated empty report.
  Results are private and not cached. Source records are reauthorized at their own destinations.
- The analysis route skips legacy catalogue, bundle, rate and purchaser loading. Comparisons,
  metric details and option pages have 12 rows. Source facts aggregate before paging.
  Product cards page by state and the currency ranking pages independently in sets of 24.
  The global ranking maximum and lifecycle counts cover the entire matching set.
  The directory uses 10, 20 or 50 rows. Price intervals and buyer counts follow the catalogue
  contract. Purchaser contract pages of 12 load only when the tab opens. Template and bundle
  selectors search across product pages. The original /api/products snapshot remains for
  other consumers. Existing bundle and rate panels still load on the directory page.
- No new table, migration, cache, write route, AI purpose or financial permission.
  Customer research, demand mapping without reliable product evidence, settlement allocation
  and attribution of unlinked feedback are deferred. Phase 9B must establish project
  membership, participant purpose, evidence access, retention, export and erasure before
  processing research material. Student AI and family report permissions do not confer consent.

## v3.60.1 verification

Run `npm run test:product-performance:postgres` with the local PostgreSQL 18.7 development image.
It creates an isolated tmpfs cluster, applies the real migrations, exercises the business continuity
fixture and rolls back before running the cohort suite. Set `PERFORMANCE_PLAN=1` to emit the
analyzed JSON plan. Use ignored local storage for the output.

The synthetic fixture included 121 visible products, 241 cohorts, 243 enrollments, 3 students,
241 opportunities, 122 contracts including one without a product, 122 payments, 121 refunds,
242 attribution records and 242 cases. A second workspace supplied an inaccessible product.
The existing business fixture uses setup states for quote and refund approval. The bulk rows
test reads, not the approval process. No live records, production access, AI or email.

- One family had two siblings on a shared CNY 500 contract. March gross receipts were 300,
  with a separate paid refund of 25 and snapshot net 275. Each receipt drilled to the same
  contract. The cohort counted the shared contract and excluded its amounts. Confirmed school
  entry on a leap day, an active case beside a completed case, two evaluated goals, one
  achievement and one observation remained separate.
- USD 6,000 of direct contract value excluded the unassigned 999. March receipts were 4,800,
  April refunds 600 and current net 4,200 in both views. 120 wins and 120 losses were present
  in March. The last win page had 12 records. The final product page contained one product.
  The same student appeared in many cohorts without inflating the portfolio headcount.
  The operations role could not drill finance, finance had no education or pipeline data,
  a changed actor could not replay the prior scope and an unrelated cohort was refused.
- One warm local request as a synthetic SUPER_ADMIN under crm_app, single client, March USD,
  page 1 returned 5,039 JSON bytes. Elapsed time went from 2,689 ms to 1,323 ms. PostgreSQL
  EXPLAIN ANALYZE went from 2,614 ms and 153,123 shared buffer hits to 1,338 ms and 80,361
  hits. The goal and outcome index scans each ran once instead of 242 times. The plan still
  includes indexed attribution lookups and per-record RLS. No new index, persistent summary
  or capacity guarantee. A separate detail timeout was fixed by limiting student label
  resolution to the actual detail page. The original five-second test limit was retained.
- The current eight-entry Revenue suite passed, including commission, and the financial buyer
  suite passed its channel, privacy and management regressions. The performance fixture does
  not independently prove nonzero posted revenue, commission and guardian feedback on a single
  product. The underlying domain regressions are separate evidence.

### Candidate and browser evidence

Local base 92ac1457ab611256f18b76f6ddd7aa45ca848d41, staged patch SHA-256
`869c3aa206fccb94cf265758d65c60b22ccf8277a5c3dd8e1d39bfe6dd45ad24`
before adding this evidence note. The note is excluded from the image. Node 26.15.1,
npm 12.2.3, PostgreSQL 18.7, Playwright Core 1.66.1 and Chromium 1260
(161.0.8219.4). The migration tree matched all 172 original Git blobs.

- Local and Docker application contracts passed 560 tests each, public privacy 15.
  Production Dockerfile verification image index
  `sha256:1782ae8654bf8903ff7bcd61ff76061bc6a95f1502bfc07d52156623eb7d9898`
  passed build, typecheck, lint and 227 deployment checks. The conditional schema
  test skipped in the build and passed separately on an empty PostgreSQL database.
- The product-cohorts phase passed four Chinese and English viewport checks (375 and
  1440 px) with the real CSS and simulated authenticated cohort API. The phase checks
  rejection of a cross-site POST, an unauthenticated same-origin request and automatic
  numbering. It no longer tries to fill the hidden automatic code field.
- Separately, the same verification image served a synthetic authenticated session
  against PostgreSQL. Chromium exercised USD card paging, deferred buyer loading,
  receipt drill to the shared contract with two enrollment links, Back, date and
  cohort filters, last-product search, paging, reload and mobile win details.
  Document width was checked at 1280 px in Chinese and 375 px in both languages.
  Cross-workspace filters returned 403. Revoking the session blocked both the previous
  analysis and purchaser URL with 401. The initial directory response was 5,217 bytes
  for ten products without purchaser details. Four selected analysis requests ranged
  from 1,363 to 6,775 bytes and 648 to 1,139 ms on the loopback network.
- Local evidence is under `work/p901` and `work/browser-qa-chromium-1260/p901`.
  Only the targeted browser paths ran. No remote CI or production validation.

## Prior v3.60.0 baseline

- Isolated PostgreSQL 18.7 cohort contract and role tests passed. Under crm_app,
  300 synthetic product inserts plus existing fixture data returned 307 visible
  products. The foreign workspace product was excluded. A single EXPLAIN ANALYZE
  recorded 52.494 ms and 6597 shared buffer hits. This lightweight fixture does
  not measure large payment histories or concurrent production load.
- Chromium 1260 component checks at 375 and 1280 pixels in Chinese and English
  verified currency switching, zero values and keyboard selection. A separate
  32-item catalogue fixture exercised expansion, details and return to list.
- Raw local evidence is retained under work/p9. This increment does not validate
  research permissions, enrolment trend analysis or the full Phase 9 scenarios.

The verification image also served a real authenticated product API and Chromium
session against a disposable PostgreSQL 18.7 instance. The test used a synthetic
administrator, excluded the other workspace product, opened the product board and
retrieved a cohort created by save_product_cohort through the detail tab twice
across reload. Session revocation returned HTTP 401. See work/p9/e2e.log.
Local gates passed 558 application contracts, 15 privacy checks and 6 cohort tests.
Docker passed 227 deployment checks with one schema check separately passed on PostgreSQL.
