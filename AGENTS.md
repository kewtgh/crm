# Lumina CRM repository instructions

Read the current HEAD, worktree, applicable child instructions and affected contracts before editing.
Preserve existing changes. Verify the latest effective implementation, policies and consumers.
A historical report, plan or screenshot cannot establish current behavior. Keep work within scope.

The applicable sections of [engineering safeguards](docs/DEVELOPMENT_CONTRACTS.md) are mandatory,
including dependency and automation controls, AI, UI, production, privacy and cleanup. Use the
[authority index](docs/INDEX.md) to select the relevant domain sources. Update the owning contract
when behavior changes. Keep historical acceptance records intact.

## Non-negotiable boundaries

- Give each fact one owner. Trace creation, changes, reads, recovery, historical use and workers.
  Preserve cardinality and separate student identity, participation, milestones, service and outcomes.
  Exclude ineligible subjects before aggregation, pagination and links. Protect retained history.
- Never infer or fabricate historical facts, amounts, sources, approvals or policy. Use exact decimal
  calculations, explicit entity, currency and business dates. Distinguish unknown, unavailable,
  restricted, inapplicable and observed zero.
- Use forward migrations only. Never edit a released migration, ledger or historical receipt.
  Preserve Workspace, role, Capability, RLS, AAL2, owner/team, independent approval, Revision,
  Mutation Receipt and audit. Validate and reauthorize in the committing transaction. Bound definer
  and worker access. A hidden control is no authorization. Recover uncertain writes by request ID.
- Use only isolated synthetic fixtures. Keep personal data, credentials, raw evidence and operational
  details private. Store private evidence under ignored `work/`. Use the public privacy gate and
  artifact allowlist. No commercial AI or real outbound delivery without separate approval.
  Follow the [AI architecture](docs/AI_INTEGRATION_ARCHITECTURE.md), participation matrix and
  Gateway. Enforce purpose, minimization, encryption, budget, idempotency and human decisions.
- Respect `.nvmrc`, pinned npm, lockfiles, `npm ci`, integrity checks, Docker inputs and project
  cache. Never lower dependency, test, migration or release gates to make a run pass.

## Choose the verification scope

Use [regression testing](docs/REGRESSION_TESTING.md). Preview `npm run verify:affected -- --dry-run`
and include every changed boundary even when the path mapping is incomplete.

| Task | Required evidence |
| --- | --- |
| Documentation | Links, current contract, public privacy and affected metadata checks |
| Local UI | Related L1/L2 and [visual, keyboard, responsive and readback checks](docs/UI_ACCEPTANCE_STANDARD.md) |
| Domain behavior | L1 and domain L2 with actual participants, including API and workers where relevant |
| Database or authorization | L1/L2 plus isolated fresh install, affected upgrade, RLS, denial, replay and concurrency |
| Cross-domain | Above plus L3 continuous business journey and relevant browser phases |
| Infrastructure | Registry, negative paths, affected real platforms, CI, deployment and recovery contracts |
| Release candidate | L4 and [candidate checklist](docs/RELEASE_CANDIDATE_CHECKLIST.md), including full contracts and Docker verification on matching inputs |
| Production operations | Separate approval and [Bash release](docs/PRODUCTION_BASH_RELEASE.md), storage and [recovery](docs/BACKUP_RESTORE.md) runbooks |

Authorized necessary tests may exceed 60 seconds. Bound time, idle time and resources. Report progress
by stage. Inspect interrupted work before retrying. Repeat a build only after an input change or a
diagnosed failed/interrupted gate. Obtain separate approval for unrelated audits, expanding into full
historical matrices, new real policies, destructive operations and access outside task scope.
Use the pinned Playwright Core and Chromium resolver. On Windows use `npm run qa:server:start`,
`qa:server:status` and `qa:server:stop` for persistent QA. Never launch persistent npm via Start-Process.

## Closeout

Synchronize release metadata under the checklist. Before handing off a candidate run
`npm run test:contracts:raw` and `npm run release:verify` or verify the same Docker target in CI.
Record source, migration and build identity, actual results, skips, failures, limitations and
unexecuted scope separately. Commit locally after required verification. No push, production access,
deployment, remote administration or secret changes without separate authorization.

Stop task-owned services. Check consumers and recovery dependencies before removing disposable
outputs by exact path or ID. Protect development databases, volumes, caches, backups, originals,
recovery material and receipts. Never use global Docker prune or touch other projects.
