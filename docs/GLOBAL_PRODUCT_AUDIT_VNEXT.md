# CRM product reality audit

## Baseline and scope

The starting tree was clean on `main` at `03a6e5839a670c8e450d6887c949e36984876eec`, application 3.47.0, migration head 143 and 148 SQL files. The first product scan used the refreshed dependency tree and a production build from a source copy that excluded local environment files. The disposable PostgreSQL 18.6 instances used temporary storage, random credentials and loopback ports. Chromium used revision 1248. In the commercial browser checks, the actors started with seeded sessions and the application used its real routes, policies and database. Raw evidence is held under Git-ignored `work/`.

The current release and domain contracts govern this audit. The recent task, calendar, privacy, collaboration, account, approval and communication work remains accepted within its previously documented scope. This audit records new execution separately from that history.

## First-scan matrix

| Journey | User goal | Expected outcome | Observed evidence | Status | Business impact |
|---|---|---|---|---|---|
| J05 | Schedule, collect and reconcile a contract. Request a refund. | Exact retries reference a single payment or refund intention. Finance and Revenue retain separate facts. | Level 4. Two installments saved. Finance Manager recorded a partial payment. Duplicate reference and excess were rejected. Finance and reconciliation read back one payment. Identical refund with one request key returned two refund IDs and retained two requests. Revenue facts remained zero. | `FAILED` | Parallel or uncertain retries can reserve the same refund twice and create two approvals. |
| J03 | Turn qualified demand into a quote and contract. | Lead, opportunity, quote version and contract retain their relationship and purchaser. | Level 4. Organization and household progressed through lead, qualification, opportunity, linked quote and contract. Direct Contact quote and contract retained the individual purchaser. Level 6 browser observation showed an opportunity card with no quote action. The Finance form always supplied a null opportunity. | `FAILED` | The normal UI loses the commercial handoff. Direct individual qualification has no canonical lead or opportunity type. |
| J10 | Reconcile management metrics across domains. | Business facts, currencies, periods and staff eligibility agree with source records. | Level 4. Executive read returned commercial and Finance sections. Level 6. Executive page opened with an authenticated synthetic session. The historical shared PostgreSQL report fixture hit the revoked direct quality RPC before its report assertions. | `PARTIAL_PASS` | Exact staff, date-scope and aggregate reconciliation needs current-schema evidence. |
| J07 | Recognize qualifying Revenue under independent control. | A designated maker, approver and poster produce one fact, with explicit cash and correction histories. | Level 3 and 4. Integrated fixture executed policy, binding, evidence, independent review/post, original/correction history, idempotency, pagination and designation/AAL2 gates. Cash application uses a separate fixture. | `PARTIAL_PASS` | Mechanism is exercised in fictional tenants. Provider and actual accounting policy acceptance are separate. |
| J04 | Configure a cohort and advance admissions into delivery. | Enrollment, application, workflow and milestone state persist independently. | Level 3. Admissions fixture reached the task-completion segment after creating and instantiating workflow records. It called a revoked pre-v3.41 task completion entrypoint. | `PARTIAL_PASS` | Current completion and handoff still require verification. |
| J06 | Accrue and settle channel commissions. | Agreement versions and eligibility drive immutable ledger history. Settlement records a separate event from customer payment. | Level 3. Shared fixture exercised accrual, approval, paid settlement and refund reversal, then stopped on a revoked quality entrypoint. | `PARTIAL_PASS` | Core ledger writes were observed. Report and operator flow need current-schema proof. |
| J08 | Record and read student support outcomes. | Enrollment-derived identity, goals, check-ins, outcomes and analytics retain their own facts. | Level 3. Student Success golden path passed, including task linkage, omitted outcomes, retry, audit rollback, analytics and tenant scoping. | `PARTIAL_PASS` | Browser submission and read-back need additional evidence. |
| J09 | Coordinate work, appointments and communication. | Reminders, invites and completion history stay reliable across workspaces and retries. | Level 3. Appointment member selection, invitation replay, reminders, recipient scope and completion history passed. Task-to-communication delivery still needs a current run. | `PARTIAL_PASS` | Scheduling and notifications are supported by real persistence. End-to-end communication remains unverified. |
| J11 | Carry out authorized governance and recovery. | Review binds to an exact request. Restore and artifact actions honor scope and retain evidence. | Level 3. Privacy review/replay, stale snapshots, second review, exactly-once correction or export queue, RLS and recovery replay passed. No artifact worker ran in that privacy case. | `PARTIAL_PASS` | Remaining work covers real import, export artifact delivery and quality remediation. |
| J01 | Bring an employee safely into their workspace. | Invite, first sign-in, initial password/MFA, offboarding and permission changes work. | Level 1 and 4. Role and session flows were inspected. An authorized Finance Manager with a seeded session could record a payment. | `PARTIAL_PASS` | Invite-to-login, workspace choice and offboarding require their own execution evidence. |
| J02 | Maintain organizations, contacts, households and independent guardian permissions. | Relationships and consent persist, with authorized access and tenant isolation. | Level 4. Quotes and contracts retained organization, representative, household and individual identities. Other-workspace contract read returned no matching record. Household membership, guardian authorization, contact visibility and consent need dedicated cases. | `PARTIAL_PASS` | Financial identity works on tested paths. Full relationship and permission lifecycle remains open. |
| J12 | Find and complete common work from role-appropriate workspaces. | Canonical pages and next actions work on desktop and narrow screens. | Level 6. Representative authenticated pipeline, Finance, contracts and Executive pages loaded. Pipeline at 375 px had no page overflow. The commercial handoff was missing. AI, portal and automation have current workspace surfaces. Connected provider or guardian operation was not exercised. | `PARTIAL_PASS` | The representative workspaces render. The commercial action gap blocks the linked workflow. |

## Confirmed findings

- **P1-01, trade refund replay.** Finance POST validates a refund but strips the caller-supplied key. The ordinary-trade branch of `request_refund` also drops its optional key, then calls the writer again. A second valid partial request reserves more of the same Payment and opens another approval. Finance owns the request and its approval linkage. The receipt belongs with their write transaction.
- **P1-02, opportunity-to-quote handoff.** The pipeline cards lack an action and Finance always posts `target_opportunity: null`. The canonical quote command already validates and stores a supplied opportunity and purchaser. The defect sits at the UI handoff. Keeping the relationship on Quote lets the converted Contract retain it through `quote_id`.
- **P1-03, individual pre-sale identity.** The current lead and opportunity contracts accept School/Organization and Household. Contact is already an independent individual purchaser in Finance. Extending pre-sale Contact support affects ownership, consent, pipeline reporting, imports and historical handling. **ARCHITECTURE_REOPEN_REQUIRED.**

No P0 was established within this coverage. Lack of complete execution evidence remains a release limitation.

## Owner and scope conclusions

Contract value, receivable schedule, confirmed payment, refund, custody/application, commission and posted Revenue are independently owned. The observed tests did not produce Revenue from a payment or refund. Product, Cohort, Enrollment, admissions workflow and Student Success retain independent lifecycle state. Commercial handoff can use the existing lead conversion and quote foreign keys. Personal purchase activity upstream of Quote has no supported pre-sale representation.

The historical quality and task fixtures exercised boundaries that later migrations replaced. Their permission failures establish a test compatibility issue. Current application behavior must use the replacement commands, with unchanged access controls.

## Dependency coverage

The repository inventory covered all seven package manifests, all four lockfiles, local compatibility packages, the Docker and Compose images, the Dockerfile frontend, GitHub Actions, and the supported host and offline toolchain references. Each of the three dependency-bearing npm projects resolved its full graph again within the declared compatibility ranges. The application lock contains 713 dependency entries, the email Worker 133 and the planning reference 138. The inventory records every resolved version and its baseline version. The offline deployment packages use Node built-ins. The compatibility bridge and bounded brace parser are local packages.

| Scope | Current selection | Evidence and boundaries |
|---|---|---|
| Node and npm | Node 26.13.1 LTS and npm 12.2.3 | Updated `.nvmrc`, engines, Node types, CI and Docker. The installed development Node binary was checked against the upstream SHA-256. [Node.js LTS release](https://nodejs.org/en/blog/release/v26.13.1) |
| Application | Vinext 1.4.7, Next 16.4.6, Vite 8.4.0, ESLint 10.16.0, Tailwind 4.3.5 and matching refreshed dependencies | Full lock graph was re-resolved and passed npm audit. The TypeScript 6 API alias remains for compatibility and the compiler alias uses stable TypeScript 7. |
| Worker and planning | Wrangler 4.169.1, Prisma 7.10.1 and Effect 3.22.5 | Worker follows Wrangler's pinned Miniflare line and keeps Undici on its patched 7 series. Stable Prisma remains selected while the 8.x registry channel is a release candidate. Effect uses its patched 3.x line. Both npm audits passed. [Effect advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw) |
| Browser | Playwright Core 1.64.1 and Chromium 1248 | Playwright 1.65.1 ships a different Chromium. The project requires revision 1248. [Playwright releases](https://github.com/microsoft/playwright/releases) |
| Database | PostgreSQL 18.7 on Debian trixie | PostgreSQL 19.0 is available. Existing version-18 data directories require a separately accepted major upgrade. [PostgreSQL release notes](https://www.postgresql.org/docs/release/) |
| Container tooling | Dockerfile frontend 1.29.0 and BuildKit 0.35.1 for new builders | Existing audited BuildKit images remain recognized. Verify the installed maintenance program before changing a builder. [BuildKit releases](https://github.com/moby/buildkit/releases) |
| CI and operator-managed tooling | Checkout 7.0.1, Setup Node 7.1.0, Upload Artifact 7.0.2 | Immutable pins were updated where already used. The provisioning guide records current Docker Engine, Compose, Buildx, Caddy and cloudflared versions. The explicit Compose 2.40.3 compatibility fixture continues to exercise the oldest supported family. [Deployment guidance](DEPLOYMENT.md) |

The npm 12 lock-only operation hit a known Tailwind bundled-tarball limitation. Standard installation generated the lock while preserving the default policy for remote dependencies and install scripts. [npm CLI issue](https://github.com/npm/cli/issues/9800)

## First remediation pass at v3.47.0

The first candidate used Node 26.13.1, npm 12.2.3 and disposable PostgreSQL 18.7 through migration 144. Level 3 refers to PostgreSQL/RPC. Level 4 refers to real HTTP, application logic and PostgreSQL. Level 5 refers to Chromium with fixture APIs. Level 6 refers to Chromium with the running application and real disposable database. The browser used version 156.0.8078.4, revision 1248. Commercial actors had seeded sessions.

| Journey | Status | Current execution and remaining boundary |
|---|---|---|
| J01 | `PARTIAL_PASS` | Level 3 and application auth repositories. Non-sales account creation and login, role changes, reported eligibility, offboarding, audit retention, MFA and device cleanup and cross-workspace denial passed. Delivery of the invitation and first-time MFA/device interaction in an actual browser remain open. |
| J02 | `PARTIAL_PASS` | Level 3 tested three-person family creation, owner/manager visibility, peer/downward denial, administrator hierarchy, consent independence and workspace isolation. Level 4 verified individual, organization representative and family buyer read-back. Guardian authorization and the full relationship flow through the UI remain open. |
| J03 | `PARTIAL_PASS` | Level 4 and 6. Organization and household led from qualification to Opportunity, then actual browser quote creation, reopening and contract conversion through the API. Both Quote versions kept the entered price independently of the Opportunity estimate. Contact purchase passed Quote to Contract. Individual qualification and Opportunity are outside the present subject model. |
| J04 | `PARTIAL_PASS` | Level 3 golden path reached task completion, submitted application, interview, decision and completed workflow. The private fixture uses current versioned task completion. Operator browser and template-edit handoff coverage remain open. |
| J05 | `PARTIAL_PASS` | Level 4 and 6. Two installments, partial collection, cross-workspace denial, duplicate reference and excess denial, refund concurrency and conflict, receipt, completion, reconciliation read-back and zero Revenue facts passed. A browser replay after a lost success response retained one request. A different payer cannot be represented independently in the current trade Payment command. |
| J06 | `PARTIAL_PASS` | Level 3 verified agreement versions, eligibility from confirmed payment, per-currency accrual, immutable history, post-settlement refund reversal, settlement race and read isolation. The operator's full browser workflow remains open. |
| J07 | `E2E_PASS` | Levels 3 and 4 exercised synthetic Revenue governance, evidence, corrections, approval, posting and fact read-back. The cash suite verified application/reversal races and retained the boundary from Revenue. The real HTTP route used actual sessions and PostgreSQL through a framework request adapter. This status covers the local product mechanism. |
| J08 | `PARTIAL_PASS` | Level 3 passed enrollment-derived Case, Goal, Check-in, Health, Risk, Intervention, Outcome and analytics. Level 5 covered chart values, no-data presentation and keyboard use. Real browser mutation remains open. |
| J09 | `PARTIAL_PASS` | Level 3 covered calendar reminders, invites, retention, command retry, communication receipts, consent and redelivery. A live provider was not used. |
| J10 | `PARTIAL_PASS` | Level 3 checked sales eligibility and historical contribution, Finance and commission amounts per currency, period/timezone, scoped reads and report redaction. Level 4 and 6 opened the Executive report against real data. Full browser drill-down parity across all report surfaces remains open. |
| J11 | `PARTIAL_PASS` | Level 3 passed privacy governance, repeat-safe restoration, multi-file relationship import preflight/apply and data quality command usage. Real export download/expiry and browser XLSX entry remain open. |
| J12 | `PARTIAL_PASS` | Level 6 opened the principal commercial workspaces and ran the new 375 px handoff. Level 5 completed 15 finance and support page/viewport checks. Guardian, AI and automation provider lifecycle remain open. |

### First-pass repair evidence

- **P1-01 verified.** The same trade refund key returned one refund across simultaneous requests and a later retry. One approval and one receipt were persisted; changed input returned HTTP 409 and another workspace could not access the request. The refund was completed and the linked Payment and reconciliation were read back. Chromium retried the identical bytes after a committed response was lost. An intentional second refund uses a new key. An unconfirmed form attempt currently lives in the open page session.
- **P1-02 verified.** Opportunity cards surface the quote action for roles that can view Finance and create quotes. The Finance page reloads the opportunity under regular record access, derives the purchaser from that record and submits the existing Quote link. The institution and family scenarios re-opened the created quote and converted it to a contract with the original relationship. Direct Contact quote creation remains available.
- **P1-03 and separate payer identity remained open at this point.** The v3.48.0 follow-up below records the selected owners and their validation.

The original commercial-links Chromium phase timed out on an obsolete Chinese contract-link label and logged an unmocked contract-document request. Its initial opportunity, event and quote observations survived. The current analytics-finance phase passed 15 checks. The actual commercial chain and refund recovery were independently executed at level 6. The original historical fixtures were preserved. For PostgreSQL, private source copies substituted the current authorized quality and task commands while retaining the original assertions.

## First-pass verification

Tested source starts at `03a6e5839a670c8e450d6887c949e36984876eec` and includes the local candidate. Worktree content fingerprint excluding these audit documents is `ddb362e94d4e5000f6e28e66fb9eca040b9da90c222b4b93f4c72c8110a930d6`. Synthetic browser evidence uses a separate production build from the same application source, with the PostgreSQL test schema at migration 144.

| Gate | Result |
|---|---|
| Production build on Windows | PASS |
| Typecheck and lint | PASS |
| Complete contracts | PASS, 414 application and 8 CAPTCHA |
| Deployment contracts on Windows | PASS, 218. One conditional PostgreSQL case skipped because `DEPLOYMENT_TEST_DATABASE_URL` was absent. |
| Docker `npm run release:verify` | PASS. Ordered Dockerfile verification passed build, typecheck, lint, 422 contracts and 218 deployment contracts with the same one conditional skip. |
| Public repository privacy | PASS, 14 |
| Migration discovery and checksums | PASS, 149 SQL files through `202611300144_trade_refund_receipts.sql`. Real suites applied the chain in disposable PostgreSQL. |
| Dependency audits | PASS on the application, Worker and planning locks. Worker lint and 125 tests passed. Prisma schema validation passed. |
| Chromium and HTTP | The two original failures passed targeted real-app checks. The official analytics-finance phase passed 15 fixture checks. The historical commercial-links phase has the fixture failure documented above. |

The first Docker attempt stopped on a registry connection reset during `npm ci`. The same candidate succeeded on retry. The verification image manifest-list digest is `sha256:65867ffe672b4ff7e53e313b47d7314eb650576f46477af47eb0c443e88dcbcd`.

This pass ended at application version 3.47.0 with an unstaged patch of 77 files. The individual sales gap deferred the checkpoint.

## v3.48.0 targeted remediation

| Journey | User goal | Expected outcome | Actual evidence | Status | Business impact |
|---|---|---|---|---|---|
| J03 | Turn an individual, household or institutional prospect into a contract. | Qualification, opportunity, accepted quote and contract retain purchaser identity and approved price. | Levels 3, 4 and 6. All three purchaser types converted and linked in real HTTP and reopened after the Chromium quote handoff. A personal record progressed through the actual Lead, Opportunity and Finance forms to a reopened Contract at 375 px. The contract displayed its purchaser and accepted CNY 128 after an Opportunity estimate of CNY 197. | `E2E_PASS` | An operator can advance a personal purchase with an existing Contact and use the same commercial entry points as other buyers. |
| J05 | Collect from a different payer and settle a partial refund. | Trade receipts, reconciliation, contract value, receivable, payer and Revenue retain separate ownership. | Levels 3, 4 and 6. A Finance Manager recorded both Contact and Organization payers against installments. A Finance Specialist read the receipt and reconciliation without the hidden payer. Rejected parties included a private Contact and a Contact from another workspace. The browser replayed the committed request unchanged after losing the response. PostgreSQL retained one Payment, payer link and reconciliation. A partial refund settled against its original Payment. | `E2E_PASS` | Ordinary trade collection can distinguish the actual payer from the purchaser. Retry, reconciliation and refund facts are recoverable. |

- **P1-01 and P1-02 closed.** The original refund replay and commercial handoff passed again. Concurrent refund retries returned one request and one approval. Changed refund input returned HTTP 409. Each purchaser type retained its opportunity link and accepted quote terms.
- **P1-03 closed.** Migration 145 gives private Leads and Opportunities a workspace-bound Contact buyer. Assignment uses the recipient's existing Contact edit rights. The existing conversion, quote and contract records retain the buyer. The actual validation rejected a different purchaser on a linked quote and excluded both same-workspace peers and other-workspace actors. Contact ownership, communication consent and education relationships remain separately governed.
- **P1-04 closed.** Migration 146 adds an optional Contact or Organization link to the existing trade Payment transaction. A transaction-bound receipt handles uncertain retries. The payer can be read by actors with access to the payment and party. The recorded purchaser, amounts and reconciliation stayed consistent and no Revenue fact was generated by the tested trade operations. Historic payments retain their original evidence.
- **P1-05 closed.** Real Chromium exposed a wrong purchaser on a reopened Contract. The embedded relation used only the workspace column of the compound buyer key. Contract and Opportunity now share the existing RLS-scoped name projection keyed by purchaser type and ID. The quote API supplies null defaults to its RPC for omitted optional targets, so those requests reach the business validation. Reopening among multiple purchasers displayed the linked Contact and accepted amount.

No P0 was established by the representative cases. The remaining J01, J02, J04, J06, J08, J09, J10, J11 and J12 items retain the first-pass `PARTIAL_PASS` boundaries. J07 retains its earlier local mechanism evidence. Provider delivery, applicable production accounting policy, privacy export artifact delivery and representative end-to-end coverage of those remaining journeys are unverified. The follow-up uses the two already-scoped journeys and their affected regressions.

### v3.48.0 verification record

The tested source uses base Git SHA `03a6e5839a670c8e450d6887c949e36984876eec` and worktree content fingerprint `2f05ae1fc17bebbc40ee14702e6bb1cea181a10e077f06d842fec2abccab4cde`. The fingerprint excludes these two audit documents. Node 26.13.1, npm 12.2.3, PostgreSQL 18.7 and Chromium 1248 were used. The NVM inventory listed only Node 26.13.1.

| Gate | Final result |
|---|---|
| PostgreSQL and RPC | PASS for Lead Pool, personal buyers, management, commission, admissions, Revenue and cash custody. Upgrade preserved actual fictional legacy financial rows from schema 114. All eight Revenue child suites passed. The combined command reached its 58-second bound after six child passes. Workspace and commission also passed standalone. |
| Real local HTTP and Chromium | PASS for J03 and J05, including narrow-screen user actions, post-reload facts and uncertain payment and refund recovery. |
| Chromium fixture phases | PASS. `commercial-links` passed four localized viewport cases. `analytics-finance` passed 15 cases. The former now uses current labels and scoped fixture responses for the APIs loaded by its tested pages. |
| Complete contracts | PASS. 414 application and eight CAPTCHA contracts. The separate Lead Pool contract suite passed eight cases. |
| Typecheck, lint and release metadata | PASS. Version metadata aligns at 3.48.0. |
| Public repository privacy | PASS, 14 tests. |
| Migration discovery and checksums | PASS, 151 SQL files through `202611300146_trade_payment_payers.sql`. Migrations 144–146 were appended and applied in disposable PostgreSQL. |
| Docker `npm run release:verify` | PASS. The production Dockerfile's verification target ran the build, typecheck, lint and 422 contracts in order. Of 219 deployment contracts, 218 passed and one conditionally skipped because `DEPLOYMENT_TEST_DATABASE_URL` was absent. |

The verification manifest-list digest is `sha256:71dc590ce169413decb36f41e21f8c27d925d763fda8340b114f8b56ede00f0b`. The candidate scope covers 120 files including the earlier dependency refresh, the audit repairs, the verification fixtures and documentation. Evidence remains under ignored `work/`. Push, deployment and Production access counts are zero.
