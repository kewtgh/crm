# Repository agent instructions

These instructions apply to Lumina CRM. Follow any more specific instructions in an applicable
subdirectory. The repository's current product contracts and pinned toolchain are authoritative;
do not treat historical implementation details, conversation summaries, or a proposed roadmap as
proof of current behavior.

## Task scope and source of truth

- Before editing, inspect the current Git HEAD, worktree, applicable instructions and the relevant
  product, architecture, security and release contracts. Preserve existing user changes. Never
  revert unrelated work, silently downgrade a dependency, or replace an established subsystem
  simply because another implementation is easier to generate.
- Identify the business problem, the authoritative data source and the affected read, write, UI,
  worker and recovery paths. Trace the actual implementation, including the latest effective SQL
  definitions and policies, rather than assuming an old migration or a component describes the
  entire behavior. Prefer a small complete fix to a partial workaround or speculative abstraction.
- Read only the documentation relevant to the task. Use the following as entry points:
  - [Business relationship cardinality](docs/BUSINESS_RELATION_CARDINALITY.md)
  - [Student identity and recovery](docs/STUDENT_IDENTITY_LIFECYCLE.md) and
    [Student progress tracking](docs/STUDENT_PROGRESS_TRACKING.md)
  - [Admissions](docs/ADMISSIONS_ARCHITECTURE.md),
    [Cohort and Enrollment](docs/COHORT_ENROLLMENT_ARCHITECTURE.md), and
    [Student Success](docs/STUDENT_SUCCESS_ARCHITECTURE.md)
  - [Management Intelligence](docs/MANAGEMENT_INTELLIGENCE_ARCHITECTURE.md)
  - [AI architecture](docs/AI_INTEGRATION_ARCHITECTURE.md),
    [AI participation matrix](docs/AI_INTEGRATION_MATRIX.md), and
    [AI administration](docs/AI_PLATFORM_ADMIN.md)
  - [UI design system](docs/CRM_UI_DESIGN_SYSTEM.md)
  - [Production release](docs/PRODUCTION_BASH_RELEASE.md),
    [Backup and restore](docs/BACKUP_RESTORE.md), and
    [Production candidate checklist](docs/RELEASE_CANDIDATE_CHECKLIST.md)
- Update the applicable domain documentation when an authoritative contract changes. Keep business
  defaults, route catalogs, provider parameters and deployment procedures in their owning documents,
  not in this file. A roadmap entry or a passing test of another candidate does not establish an
  implemented or verified feature.

## Node runtime and dependencies

- Use the Node.js LTS version pinned in `.nvmrc` for development and verification. Keep package
  engines, the pinned npm toolchain, Docker images and CI aligned with the repository's contracts.
- Preserve locked, reproducible installs and the production runtime dependency closure. Do not
  replace `npm ci` with an unconstrained install, disable integrity/TLS checks, or weaken security
  and dependency gates to make a build pass. Change dependency pins only for a justified task.
- Preserve the shared project-owned BuildKit npm download cache, independent production dependency
  installation, version-independent dependency inputs and bounded transient-network retries. Do not
  purge caches or recreate the builder as a routine response to a network or compilation failure.
  Follow the existing build and release contracts when modifying these mechanisms.

## Business facts, identity and lifecycle

- Give each business fact one authoritative owner. Derive displays, reports and reminders from that
  source. Work completion, an inferred outcome and a confirmed business result are distinct facts.
  Do not synchronize duplicate status fields or infer a confirmed fact from an unrelated status.
- Choose single links, multiple links or batches of independent records according to the business
  relationship and any attributes carried by each link. Preserve one accountable owner or canonical
  subject where required. A multi-select UI is not a reason to change the domain model. Reuse
  existing relation tables and write contracts before creating another relationship system.
- Account for creation, revision, transitions, cancellation, recovery, historical data and access
  when changing a business workflow. Use the same eligibility and lifecycle rules for normal reads,
  writes, searches, selectors and workers. Exclude ineligible records before pagination and
  aggregation. Recheck authority and relevant state inside the committing transaction.
- Keep Contact identity, Student identity, Enrollment, Application, Admission Milestone, actual
  school entry, Transfer, Student Success and annual Progression distinct. Contact classification
  alone does not establish or revoke a Student profile. A CRM enrollment, offer, payment, completed
  task or AI suggestion does not confirm visa issuance, actual school attendance or transfer.
  Preserve independent attempts, attendance episodes, explicit confirmation and historical outcomes.
- A record in the recycle bin or an otherwise ineligible subject must not reappear through a normal
  detail URL, nested relation, selector, recommendation, cache or background job. Respect the
  separate recovery and identity-revocation contracts. Retain authorized historical facts without
  reopening the subject or exposing private labels. Do not use UUIDs as default user-facing names.
- Do not infer historical business facts or silently repair ambiguous data. Use a scoped read-only
  diagnosis, explicit evidence and authorized corrective commands. Preserve valid related records,
  audit history and required financial retention. Avoid destructive or speculative backfills.
- Use canonical metrics, business dates, exact decimal arithmetic and explicit currency scope for
  financial and management facts. Distinguish unknown, unavailable, restricted and observed zero.
  Preserve historical timestamps, revisions and idempotency receipts.

## Database, authorization and automation

- Use new forward migrations for released schema or policy changes. Never edit the bytes or
  checksums of an already published migration, fabricate a migration ledger, or change historical
  receipts to bypass compatibility checks. Verify a fresh install and the affected upgrade path
  where the change requires them, using isolated synthetic databases.
- Reuse the existing database gateway, RPC contracts, workspace context, RLS, capabilities,
  owner/team scope and AAL2 protections. Enforce permissions at the server/database boundary, not
  merely in UI visibility. A `SECURITY DEFINER` function or worker role must have a bounded purpose,
  explicit actor/subject eligibility checks and no unintended grant expansion.
- Validate request and response shapes; use existing request receipts, revision checks, transaction
  locks and audit contracts for mutations. Do not report success on an uncertain result. Recover or
  retry according to the original request contract. Multi-record writes must have an explicit
  atomicity or per-item outcome contract; joins must not multiply records, totals or deliveries.
- Reuse existing task, notification, reminder, automation and worker infrastructure. Deterministic
  dates, eligibility, accounting and workflow rules remain deterministic. Use bounded work,
  concurrency and retries, durable identities and idempotent dispatch. Reconcile pending work when
  dates, owners, permissions or lifecycle states change without overwriting completed history.
- Exercise changed boundaries with the actual participants, such as API and PostgreSQL, worker and
  database, or Compose and the container entrypoint. Unit tests and fixtures cover narrower cases.
  Do not bypass this requirement with string-matching assertions or simulated success alone.

## AI integration

- Route every external model call through the existing AI Gateway and approved Provider adapters.
  Use stable capability/Route contracts, registered models, versioned prompts and validated output.
  Do not hardcode provider credentials, model identifiers or prices in business UI or introduce
  independent model clients, routing, usage accounting or prompt stores in feature modules.
- Follow the implemented AI architecture and participation matrix. Enable a Route only after its
  actual business journey, permissions, data policy, output and non-AI fallback work. Clearly
  distinguish rule-based suggestions, model-generated drafts and confirmed business facts. Do not
  claim that a planned phase, a placeholder Route or a protocol test is a completed integration.
- Authorize the actor and source, minimize and classify outbound fields, and enforce current
  provider policy, model capabilities and budget before dispatch. Preserve the chosen configuration
  version for the run; recheck applicable access and revocation before dispatch, result access,
  review and formal execution. Fallback is subject to the same checks, not a policy bypass.
- Keep identifiable personal data and sensitive source material outside external model requests by
  default. A new processing purpose or personal-data Route requires explicit policy and privacy
  review, minimized fields and verified retention/export/deletion behavior. Never transmit identity
  or passport numbers, complete visa documents, payment credentials, passwords, API keys, database
  URLs or other secrets. Do not infer a child's psychological diagnosis or personality label, or
  automate admission, eligibility, pricing or treatment decisions from sensitive attributes.
- Treat source documents, user text, tool arguments and model output as untrusted data. Validate
  structured outputs, resolve evidence and record references on the server, and do not execute
  arbitrary model-generated SQL, shell commands, code or unrestricted network/tool requests.
  Keep system safety controls outside editable business prompts.
- Keep generated analysis and drafts separate from confirmed facts. Review them in the context of
  current source revisions and actor permissions. Reuse existing commands, approval and audit when
  a person submits a business action. Do not automatically send customer messages or change
  student, contract, financial, privacy or permission facts on the strength of model output.
- Protect Provider credentials with the existing server-only encryption/key-version contract and
  write-only replacement UI. Follow the approved endpoint and connection policy, including SSRF
  protection, TLS validation and restrictions on redirects. Keep AI runtime egress separate from
  Git, Docker and BuildKit proxies. Never copy credentials to the client, logs or public evidence.
- Reserve budget atomically before dispatch, account for attempts and concurrency, and preserve
  provider usage, pricing basis and settlement status. Missing usage or an uncertain request is
  not zero cost. Do not retry or fall back blindly after an ambiguous dispatch or release an
  unresolved reservation merely to admit more work. Keep raw prompts and personal data out of
  generic Activity/Audit logs; preserve the existing encrypted, expiring draft contract.
- Use bounded synchronous requests for the implemented short-call flow. Before adding long-running
  or scheduled AI execution, implement the required queue/lease, cancellation and recovery
  contracts. Disabled AI, absent credentials, exhausted budget or provider outages must not block
  ordinary CRM, deterministic reminders, other workers, backups or production health acceptance.
- Verify the actual business journey with synthetic fixtures, including transport, persistence,
  permission changes, budget concurrency, uncertain outcomes and human review. Commercial calls
  need explicit account and budget approval. A synthetic or protocol test is not evidence of a
  live commercial connection or actual provider billing.

## UI and reusable components

- Use the existing design system, localization, accessibility and shared form contracts. Prefer
  fixing a genuinely shared component over adding page-specific workarounds. Keep `DateInput`,
  range/precision pickers, `SearchableSelect`, `SearchableMultiSelect`, relation wrappers, record
  headers, action menus and drawers compatible with their callers. Do not introduce competing
  generic components or a second design system without a justified requirement.
- Preserve business date precision, date-only values, timezone semantics, min/max and form
  validation. Do not turn an unknown or partial date into a confirmed complete date. A calendar
  control's visual selection must not change business facts or silently submit unconfirmed values.
- Preserve keyboard and focus behavior, controlled/uncontrolled values, FormData and reset
  semantics, disabled/readonly states, loading and error handling, and stale-request cancellation.
  Resolve labels from authorized records and use stable type/ID keys; do not identify an item by
  name, array index or an unrelated selected object.
- Verify actual rendered behavior for affected desktop/mobile and Chinese/English states, including
  applicable menus and drawers. Measure geometry when alignment is the defect; check visible
  controls, clipping, overflow, layering, focus and real saved/read-back values. Do not use DOM
  existence, CSS declarations or screenshots alone as proof that an interaction works.

## Production and operational safety

- Follow [production storage governance](docs/PRODUCTION_STORAGE.md). Keep preview and execution
  on one locked policy. Verify exact identities and recovery dependencies before removal, measure
  space again before building, and distinguish cache estimates from actual filesystem free bytes.

- The Bash `deploy/production.sh` entrypoint and its current runbooks own routine production
  releases and maintenance. Keep the dedicated CRM Rootless Docker daemon, Compose project,
  runtime secrets, database/volume identity and shared locks isolated from other projects. Do not
  revive a legacy controller or add a parallel deployment path for a scoped feature.
- Preserve backup admission, protected-set reconciliation, exact migration-ledger/schema and image
  identity checks, local/worker/public health acceptance, and durable request/receipt recovery.
  Never skip these gates, falsify evidence, manually delete a pending request, or replay an archived
  failed request. A running application is not necessarily an accepted release. Resolve a pending
  release at its recorded stage and SHA using the documented recovery procedure; do not blindly
  pull a newer checkout or roll back an incompatible schema.
- Follow the configured encrypted backup mode, not an assumed remote or local policy. Maintain
  complete database/object sets, protected recovery points, bounded capacity and exact restore
  evidence. Archive authentication or `pg_dump` success alone is not full database restore proof.
  Validate capacity before maintenance downtime. Do not remove protected markers or delete recovery
  artifacts without the governing evidence and authorization.
- PostgreSQL maintenance must retain data-volume and cluster identity, use the approved image and
  locale checks, and verify backups and recovery. Repair affected objects before refreshing collation
  versions; never merely suppress a warning. Preserve the distinction between a failed upgrade with
  the original service restored and a successful upgrade.
- Do not access or change production, push, deploy, alter production secrets or infrastructure, or
  perform destructive maintenance without separate explicit authorization. Development validation
  must not use production sockets, credentials, customer data, volumes or backups. Production
  diagnostics must minimize and redact outputs.

## Production candidate verification

- Targeted feature QA is not production-candidate acceptance. Before committing or handing off a
  production candidate, run the changed behavior checks and the complete
  `npm run test:contracts:raw` without removing tests. Investigate stale assertions separately from
  defects; preserve unrelated coverage and existing security gates.
- Run `npm run release:verify` in development Docker, or obtain a successful CI Docker verification
  for the same candidate. This uses the production Dockerfile's `verification` target, including
  build, typecheck, lint, full contracts and deployment contracts in their actual order. Use the
  production runtime/Operations images and real Compose integration when a changed boundary
  requires them; verification of a different target is not proof of that boundary.
- Record the tested source SHA or worktree patch, relevant pinned versions, test totals, any
  pre-existing conditional skips, Docker outcome and image digest. Keep raw evidence under ignored
  `work/`. Do not substitute a previous SHA's CI result. A failed/NOT_RUN gate cannot be reported
  as passed, and skipped checks do not count as passed.
- Documentation-only candidates skipped by automatic CI require manual workflow dispatch or local
  verification before candidate handoff. After an input-changing correction, rerun affected gates
  and the verification build; updating only a report need not repeat unchanged image input.
- Follow [the production candidate checklist](docs/RELEASE_CANDIDATE_CHECKLIST.md). Verification
  does not authorize a production deployment or replay of an archived request. Do not claim
  branch-protection or required-check settings have been verified merely because a CI workflow exists.

## Public repository privacy gate

- Conversation content and local operational files are not automatically Git-safe. No future CRM
  change may introduce real company identity, real customer/counterparty information, production
  secrets, private infrastructure data or real transaction evidence into the public repository.
- Use independently fictional fixtures, reserved example addresses, neutral reference filenames
  and repository-relative documentation paths. Keep private audit/QA evidence under ignored `work/`.
- Never publish original private contracts, source exports, raw operational logs, AI inputs/outputs
  containing private data or unreviewed screenshots. Public CI artifacts require a reviewed,
  minimized publication format. Do not store private values in public denial lists or reproduce
  them in error messages. Check the candidate for unintended sensitive content, using the existing
  public-privacy gate (`npm run test:public-privacy`).
- Credential rotation and public history rewrites require separate explicit authorization; deleting
  a value from current files does not remove historical exposure.

## Keep audits and verification strictly time-bounded

- Do not turn a scoped implementation task into a repository-wide audit, release audit, or full
  regression campaign unless the user explicitly asks for one. Work in short, visible steps. Run
  one bounded check at a time and report its result before starting the next category of work.
- Keep extra QA targeted to the affected behavior and applicable browser phases. These limits apply
  to optional expansion. Required integration and production-candidate gates still run.
- Do not run the complete ten-phase Chromium matrix, the complete database suite, or repeated full
  builds for a scoped change without explicit user approval. Any single optional audit or QA
  command expected to take more than 60 seconds requires advance user approval. A normal required
  build may use its existing repository timeout, but must not be repeated unless source affecting
  the build changed or a failed/interrupted required gate needs a justified retry.
- Stop expanding the audit once the requested behavior and its required checks are covered.
  Summarize remaining optional checks instead of executing them. If a tool call is interrupted or
  ambiguous, first inspect whether it already completed. Do not immediately rerun or broaden it.
- On Windows, never start the persistent QA server with `Start-Process npm.cmd`: descendant
  processes can retain the tool's output handles and make a successful start look hung. Use
  `npm run qa:server:start`, `npm run qa:server:status`, and `npm run qa:server:stop`; these use a
  detached direct Node entrypoint, file-backed logs, and a PID file.

## Browser QA is available locally

- This development environment has Playwright Core 1.66.1 and Chromium revision 1260 installed.
  The shared resolver accepts `ms-playwright/chromium-1260` or `ms-playwright/chromium_headless_shell-1260`,
  with an explicit `PLAYWRIGHT_CHROMIUM_1260_PATH` override; both builds must use revision 1260.
- For this repository's browser, responsive, accessibility, authentication, and release QA, use
  `npm run qa:chromium-1260` and the existing `scripts/browser-qa-chromium-1260.cjs` workflow. Use
  the relevant supported QA phase rather than the full matrix for a scoped change.
- Start the validated production build on the repository's configured local URL before QA. Keep
  the exact Chromium revision, executable and candidate evidence in the generated report under
  the existing Git-ignored `work/browser-qa-chromium-1260/` evidence path.
- The absence of an in-app Browser session is **not** a blocker and must not be reported as proof
  that browser QA is unavailable. Do not download or install another browser or silently substitute
  another Chromium revision. If higher-priority runtime policy prevents executing the pinned
  browser, state that exact policy conflict rather than claiming no browser is installed.

## Change closeout and resource cleanup

- Update the CRM release version and synchronize its metadata for each completed change. Follow the
  documented exception for a test/gate-only repair of an unreleased candidate. Create a local Git
  commit after the required verification passes. Push and deployment require separate authorization.
- At the end of each task, check the temporary files, generated outputs, QA services and development
  Docker resources used by the task. Stop task-owned services and promptly remove artifacts confirmed
  to be disposable. Keep the check scoped to the task and record what was reclaimed and what still
  needs review.
- Confirm ownership, current consumers, and rebuild or recovery requirements before removal. Use
  verified paths and exact Docker resource IDs in the development context. Preserve active resources,
  databases, data volumes, secrets, backups, unique originals and required verification evidence.
  Obtain separate authorization for destructive changes to retained data or shared infrastructure.
  Never use global prune, broad filesystem deletion or production cleanup as a substitute for
  task-owned development cleanup.
- When measuring cleanup, report host free-space changes separately from Docker-reported reclaimed
  space and logical file sizes. Do not add these unlike measures together or report unmeasured
  savings as facts.
- Close out with the actual changed behavior, relevant architecture/migration changes, validation
  results and evidence, skipped or failed checks, known limitations, any operator action required,
  and the final local version/Commit SHA where applicable. Report repository, candidate and
  production state separately; do not claim publication, deployment or live provider validation
  without evidence.
