# Repository agent instructions

## Node runtime

- Use the Node.js LTS version pinned in `.nvmrc` for development and verification.
  Keep package engines, Docker images and CI aligned with that LTS version.

## Change closeout

- Update the CRM release version and synchronize its metadata for each completed change. Create a
  local Git commit after the required verification passes. Push and deployment require separate
  authorization.
- At the end of each task, check the temporary files, generated outputs, QA services and development
  Docker resources used by the task. Stop task-owned services and promptly remove artifacts confirmed
  to be disposable. Keep the check scoped to the task and record what was reclaimed and what still
  needs review.
- Confirm ownership, current consumers, and rebuild or recovery requirements before removal. Use
  verified paths and exact Docker resource IDs in the development context. Preserve active resources,
  databases, data volumes, secrets, backups, unique originals and required verification evidence.
  Obtain separate authorization for destructive changes to retained data or shared infrastructure.
- When measuring cleanup, report host free-space changes separately from Docker-reported reclaimed
  space and logical file sizes.

## Business facts and lifecycle

- Give each business fact one authoritative owner. Derive displays and reminders from that source.
  Work completion, an inferred outcome and a confirmed business result are distinct facts.
- Choose single links, multiple links or batches of independent records according to the business
  relationship and any attributes carried by each link.
- Account for creation, revision, transitions, cancellation, recovery, historical data and access
  when changing a business workflow. Use the same eligibility and lifecycle rules for normal reads,
  writes, searches, selectors and workers. Recheck authority and relevant state where writes commit.
- Exercise changed boundaries with the actual participants, such as API and PostgreSQL, worker and
  database, or Compose and the container entrypoint. Unit tests and fixtures cover narrower cases.

## AI integration

- Route external model calls through the AI Gateway. Authorize the actor and the source under the
  existing business contract, minimize and classify the outbound fields, and enforce provider
  policy and budget before dispatch.
- Treat source documents, user text, tool arguments and model output as untrusted. Keep generated
  analysis and drafts separate from confirmed facts. Reuse existing commands, approval and audit
  when a person submits a business action.
- Verify the actual business journey with synthetic fixtures, including transport, persistence,
  permission changes and human review. Commercial calls need explicit account and budget approval.

## Production candidate verification

- Targeted feature QA is not production-candidate acceptance. Before committing or handing off a
  production candidate, run the complete `npm run test:contracts:raw` without removing tests.
- Run `npm run release:verify` in development Docker, or obtain a successful CI Docker verification
  for the same candidate. This uses the production Dockerfile's `verification` target, including
  build, typecheck, lint, full contracts and deployment contracts in their actual order.
- Record the tested source, results and any pre-existing conditional skips. Do not substitute a
  previous SHA's CI result. Documentation-only candidates skipped by automatic CI require manual
  workflow dispatch or local verification. A failed/NOT_RUN gate cannot be reported as passed.
- See [the production candidate checklist](docs/RELEASE_CANDIDATE_CHECKLIST.md). This verification
  does not authorize a production deployment or replay of an archived request.

## Public repository privacy gate

- Conversation content and local operational files are not automatically Git-safe.
- No future CRM change may introduce real company identity, real customer/counterparty
  information, Production secrets, private infrastructure data or real transaction evidence
  into the public repository.
- Use independently fictional fixtures, reserved example addresses, neutral reference filenames,
  and repository-relative documentation paths. Keep private audit/QA evidence under ignored `work/`.
- Never publish original private contracts, source exports, raw operational logs or unreviewed
  screenshots. Public CI artifacts require a reviewed, minimized publication format.
- Do not store private values in public denial lists or reproduce them in error messages.
- Credential rotation and public history rewrites require separate explicit authorization;
  deleting a value from current files does not remove historical exposure.

## Keep audits and verification strictly time-bounded

- Do not turn a scoped implementation task into a repository-wide audit, release audit, or full
  regression campaign unless the user explicitly asks for one.
- Work in short, visible steps. Run one bounded check at a time and report its result before starting
  the next category of work.
- Keep extra QA targeted to the affected behavior and applicable browser phases. These limits apply
  to optional expansion. Required integration and production-candidate gates still run.
- Do not run the complete ten-phase Chromium matrix, the complete database suite, or repeated full
  builds for a scoped change without explicit user approval.
- Any single optional audit or QA command expected to take more than 60 seconds requires advance
  user approval. A normal required build may use its existing repository timeout, but must not be
  repeated unless source affecting the build changed.
- Stop expanding the audit once the requested behavior and its required checks are covered.
  Summarize any remaining optional checks.
- If a tool call is interrupted or ambiguous, first inspect whether it already completed. Do not
  immediately rerun or broaden it.
- On Windows, never start the persistent QA server with `Start-Process npm.cmd`: descendant
  processes can retain the tool's output handles and make a successful start look hung. Use
  `npm run qa:server:start`, `npm run qa:server:status`, and `npm run qa:server:stop`; these use a
  detached direct Node entrypoint, file-backed logs, and a PID file.

## Browser QA is available locally

- This development environment has the pinned revision 1248 Headless Shell runtime installed.
  The shared resolver accepts `ms-playwright/chromium-1248` or `ms-playwright/chromium_headless_shell-1248`,
  with an explicit `PLAYWRIGHT_CHROMIUM_1248_PATH` override; both builds must use revision 1248.
- For this repository's browser, responsive, accessibility, authentication, and release QA, use
  `npm run qa:chromium-1248` and the existing `scripts/browser-qa-chromium-1248.cjs` workflow.
- Verify the rendered control and its interaction. Check actual geometry, overflow, visibility
  and focus where the change affects them.
- The absence of an in-app Browser session is **not** a blocker and must not be reported as proof
  that browser QA is unavailable.
- Do not download or install another browser and do not silently substitute a different Chromium
  revision. Keep the exact Chromium revision and executable evidence in the generated report.
- Start the validated production build on the repository's configured local URL before QA, and
  retain the report under the existing Git-ignored `work/browser-qa-chromium-1248/` evidence path.
- If a higher-priority runtime policy prevents executing the pinned browser, state that exact policy
  conflict; do not claim that no browser is installed or available in the development environment.
