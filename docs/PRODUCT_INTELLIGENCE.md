# Product & Customer Intelligence

## 9A · Product portfolio

The products workspace reuses the authenticated product_catalog_snapshot (security invoker).
Lifecycle counts use the complete filtered catalogue. Cards page within each lifecycle column.
Net collections compare product payment totals within one currency across all available dates,
after refunds as defined by the catalogue. The scale maximum is the largest visible filtered
product total in that currency. Buyer counts are distinct contract buyer tuples per product
and currency. Never sum them across products. Missing rows mean no visible metric.
Open the existing product detail for purchasers and cohort snapshots. Keep lifecycle writes
in the existing catalogue editor. No extra customer query or new write permission.

## Subsequent increments

Research projects require explicit membership and separate participant purpose authority.
Recheck original object visibility before evidence reads and aggregation. Keep findings,
counterexamples, needs and decisions distinct. A reviewed improvement may reference an
existing Task. Task completion cannot establish the result of a later effectiveness review.
Research, longitudinal reporting and new financial projections remain outside this increment.

## Operation and measurement

Open Products and filter by name, code or commercial status, then choose Product board.
Use Show more per column or comparison to expand groups of 24. Enter on the product
name opens the original detail. Select Cohorts to inspect the selected recruitment
cycle and its enrollment snapshot. Return to Product list to edit through the existing
versioned command. Archived records are excluded from the catalogue. Filters live
in the mounted page and do not persist through a full reload.

The board adds no requests. The full catalogue and purchaser rows are still loaded
by the existing products page. Its client display limit does not reduce the database
payload. A future period selector needs a separate bounded server projection. The
current all-time payment series only includes explicit payment product links.
Missing metrics may reflect permissions. There is no estimate of missing amounts.

## Acceptance scope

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
