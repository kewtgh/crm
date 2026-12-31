# Lumina CRM Bash production release

Daily release from the server

```bash
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh
```

The command fast-forwards clean `main` to the fetched `origin/main` and runs the target's release code with the original CRM locks held. It runs the Docker verification stage and builds both images. The accepted operations image backs up the database before any migration. An unchanged schema can keep serving throughout the release. A schema change stops Web and Worker after the backup and keeps them stopped until the migration ledger exactly matches the new image. Then CRM verifies both running image IDs, container health, local application readiness and public HTTPS before recording acceptance.

The terminal shows both Git commits, BuildKit step progress and bounded progress notices during long operations. Build failures show the phase, reason, exit code, elapsed time, attempt count and private log path. The private CRM log retains build details with URL credentials, URL queries and authorization headers masked. A timeout or terminal disconnect can leave a pending request or a named one-off container once database or application work has started. Inspect those before resuming.

The v3.48.4 Bash entrypoint fast-forwards and sources the v3.48.5 release library in the same shell. The target library replaces its Docker wrapper before the first build or image-schema command.

This release uses the existing CRM Rootless socket, Docker client config, named BuildKit builder, Compose project, secrets, PostgreSQL container, volumes, and accepted deployment history. Bash, Git, Docker with Compose and Buildx, curl, jq, and standard Linux tools are the host requirements. The Dockerfile supplies the application toolchain. Existing host maintenance and historical request reconciliation remain administrator operations.

The Dockerfile uses the frontend bundled in the dedicated builder. Its instructions are compatible
with the Dockerfile 1.28 frontend in BuildKit v0.34.1. This removes the separate Docker Hub request
for `docker/dockerfile`. Resolving or retrieving the Node and PostgreSQL base images may still use
Docker Hub.

Verification, Application and Operations each have at most three attempts within the stage's
15-minute budget, including backoff and termination grace. Qualifying transient errors from image
resolution or npm dependency installation retry after two seconds, then five seconds. Compilation,
tests, dependency integrity, certificate, authentication and unclassified failures stop the build.
All attempts reuse the existing builder and run before database or application changes.

The npm toolchain and both `npm ci` installs share the project's locked `lumina-crm-npm` BuildKit
download cache. The bundled Node image supplies the initial npm executable. The build checks
the pinned npm 12.2.3 archive against its SHA-512 checksum and installs it locally. Verification
warms the tarballs used by the independent `--omit=dev` install.
Complete caches can support installation while the registry is unreachable. Missing artifacts
still require the configured registry and proxy. Docker's npm runs allow up to two retries and a
90-second fetch timeout. The CI dependency security audit remains a separate step.

The Docker build checks the three root versions for consistency and prepares a version-independent
install layer for the current private application with no root install hooks or workspace links.
Changes to dependency inputs, npm configuration or vendor files still invalidate the install.
Application and Operations use the original manifest and lockfile. Download cache data stays on
the builder and remains subject to the existing BuildKit retention policy.

## Release cleanup

A newly accepted deployment runs cleanup after persisting `last-success.json` and archiving the request. Cleanup holds the same admission, deployment and maintenance locks. For a separate run, use the command below. A pending release or unresolved recovery evidence blocks cleanup. A cleanup warning leaves acceptance intact. The manual command reports incomplete cleanup with a nonzero status.

```bash
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh cleanup
```

- From v3.68.4, run `status` first. Check the accepted or pending deployment at the top level. Compare the optional `lastCleanup` timestamp, phase, target and deployment ID with that release and its log. A manual run or a newer prebuild can replace that separate receipt. Missing or unreadable evidence gives no cleanup assurance. A failure before entering the locked cleanup routine, such as lock contention, leaves the previous receipt in place.
- For a warning, preserve the release log and `last-cleanup.json` alongside `last-success.json`. Match the stage and exit code to [storage diagnostics](PRODUCTION_STORAGE.md). A timed-out client may leave server work in progress. Confirm the dedicated builder and daemon are idle before considering a new maintenance operation. Never replay the release to retry cleanup.
- Run `cleanup-status` to preview [the storage policy](PRODUCTION_STORAGE.md). The target library runs cleanup and disk admission before building, even after fast-forward from the preceding entrypoint. Normal retention is three verified pairs, pressure retention two. Independent current, rollback, target, sharing and container protections always apply.
- The locked CLI targets 8 GB normally and 3 GB under pressure with a 2 GB reserve. Each pass remeasures cache usage. The builder configuration and ownership digest stay unchanged.
- Ordinary completed Bash deployment logs age out after 30 days with at least the newest 20 deployment logs retained. Current, rollback, latest, failed and unverified logs stay available. Release receipts, request archives, recovery files, PostgreSQL images and volumes, and backups are outside routine cleanup.

The installed `lumina-crm-build-cache-cleanup.service` and `lumina-crm-storage-cleanup.service` are legacy one-shot cache cleanup aliases that share the maintenance lock. After accepting this Bash release, use the Bash command for routine manual cleanup. Keep the old units for historical maintenance compatibility. If local automation invokes them, inspect it with `systemctl list-dependencies --reverse UNIT` and `systemctl list-timers --all`. Retire any site-specific duplicate schedule once the administrator confirms its only job is routine CRM cache cleanup. Storage preparation, backup, restore tests and disk monitoring use their existing entrypoints.

## One-time adoption from v3.47.0

Review and freeze the full release SHA on GitHub `main` after the candidate's required checks pass. Schedule the first release for a maintenance window. It includes forward migrations. Pause CRM release and storage maintenance activity until adoption completes. Check that `jq` is present or install the Ubuntu `jq` package before starting.

Run in an administrator Bash session. The temporary directory and copied units are the operator's recovery material.

```bash
set -Eeuo pipefail
source_dir=/opt/lumina-crm/source
state=/var/lib/lumina-crm/deployments
old=03a6e5839a670c8e450d6887c949e36984876eec
read -r -p 'Reviewed full SHA from GitHub main: ' target
[[ "$target" =~ ^[0-9a-f]{40}$ ]]
command -v jq
crm() { sudo -Hu lumina-crm "$@"; }
test "$(crm git -C "$source_dir" rev-parse HEAD)" = "$old"
test -z "$(crm git -C "$source_dir" status --porcelain)"
sudo jq -e --arg commit "$old" '.commit == $commit and .version == "3.47.0"' "$state/last-success.json"
sudo test ! -e "$state/request.json"
systemctl show -p ActiveState -p Result lumina-crm-deploy.service
test "$(systemctl show -p ActiveState --value lumina-crm-deploy.service)" = inactive
test "$(systemctl show -p Result --value lumina-crm-deploy.service)" = success
units=(lumina-crm.service)
for service in lumina-crm-backup.service lumina-crm-restore-test.service; do
  case "$(systemctl show -p LoadState --value "$service")" in
    not-found|masked) continue ;;
  esac
  test "$(systemctl show -p ActiveState --value "$service")" = inactive
  units+=("$service")
done

crm git -C "$source_dir" fetch --no-tags origin refs/heads/main:refs/remotes/origin/main
test "$(crm git -C "$source_dir" rev-parse refs/remotes/origin/main)" = "$target"
crm git -C "$source_dir" merge-base --is-ancestor "$old" "$target"

review=$(mktemp -d)
chmod 0755 "$review"
mkdir -m 0700 "$review/before"
printf 'Reviewed files and unit backups: %s\n' "$review"
crm git -C "$source_dir" show "$target:deploy/production.sh" > "$review/production.sh"
chmod 0644 "$review/production.sh"
for service in "${units[@]}"; do
  fragment=$(systemctl show -p FragmentPath --value "$service")
  test "$fragment" = "/etc/systemd/system/$service"
  test -z "$(systemctl show -p DropInPaths --value "$service")"
  sudo cp -p "$fragment" "$review/before/$service"
  crm git -C "$source_dir" show "$target:deploy/systemd/$service" > "$review/$service"
  diff -u <(sudo cat "$review/before/$service") "$review/$service" || test "$?" -eq 1
done
bash -n "$review/production.sh"
```

If the host uses an HTTP proxy for Git, apply its existing reviewed Git proxy to the fetch in this block. The Bash release reads that setting from `deploy.env` for its own fetch. Inspect the unit diffs before installing them. The updated units serialize application starts, backups and restore tests with release work. An application service restart uses the existing PostgreSQL container.

```bash
for service in "${units[@]}"; do
  sudo install -o root -g root -m 0644 "$review/$service" "/etc/systemd/system/$service"
done
sudo systemctl daemon-reload
crm bash "$review/production.sh" adopt "$target"
crm bash "$source_dir/deploy/production.sh" status
```

Confirm `status` displays the reviewed SHA and acceptance time. For an interruption before the Git fast-forward, repeat `adopt` at the same SHA after correcting the problem. If Git is already at that SHA, use the installed entrypoint and the recovery instructions below. Keep the v3.47.0 receipt, historical logs and installed maintenance files.

## Recovery

```bash
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh status
```

- A build or backup failure leaves the accepted services running. Read the private log path printed by the command. Correct the problem and run `production.sh update REVIEWED_SHA` again.
- A pending request blocks normal updates. Check the private log and the status of any `lumina-crm-release-*` one-off in the CRM Rootless daemon. Wait for an active operation to finish. Resolve a failed operation before running `sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh resume`. Resume verifies the same source, image IDs, Compose configuration and database ledger. It skips migrations already recorded and retries public acceptance without recreating a healthy candidate.
- To restore the previous application during a pending release, use the same command with `rollback`. It requires an exact match to the previous application's schema. If the schema has advanced, recover forward at the pinned SHA or follow the independently approved database restore procedure. Preserve the pending request and backup evidence.
- After a successful adoption, use the one daily command at the top. Preserve the updated units. Before any adoption is finalized, their saved copies provide a unit-file recovery point when no release is pending and the old accepted services and schema have been verified.

## PostgreSQL collation and 18.7 maintenance

For an upload-required accepted Operations image, follow the
[one-time local backup transition](BACKUP_RESTORE.md#first-deployment-from-the-upload-required-operations-image)
before starting database maintenance. For an already accepted v3.48.8 installation with protected
sets, follow the [v3.48.8 update and recovery procedure](BACKUP_RESTORE.md#updating-from-v3488-with-protected-backups).
Local mode requires a full persisted encrypted set. `local-and-s3` also requires successful remote
upload. Maintenance verifies a full temporary-database restore in either mode.

Install these commands through a normal application release before scheduling database maintenance.
Use a clean, accepted checkout. If `status` shows an earlier request, reconcile it using the
installed release's `resume` and its recovery instructions first.

```bash
crm_release() { sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh "$@"; }
read -r -p 'Reviewed, verified main release SHA: ' release_sha
[[ "$release_sha" =~ ^[0-9a-f]{40}$ ]] && crm_release update "$release_sha"
crm_release status
```

Confirm the accepted application commit matches the reviewed SHA. The update uses the current
PostgreSQL container and existing volume. Maintenance verifies the accepted commit and both
application image identities.

```bash
crm_release postgres-collation-check
```

The check is read-only. It lists the server and cluster identity, versions and locale providers
for every database, version-mismatched explicit collations and their dependencies, and catalog
objects that may be affected through the default collation. It emits a `COLLATION_REPORT=` JSON
line with protocol version 1. Exit 0 means `HEALTHY`. Exit 2 means an inventory found
`REPAIRABLE`, `REVIEW_REQUIRED` or `UNKNOWN`. Other nonzero exits indicate a probe or host gate
failure. A normally nonconnectable `template0` with a NULL recorded version is expected.

After reviewing the inventory, explicitly approve a window for a report of `REPAIRABLE`. Confirm
that no external clients or jobs will write to the cluster during the window. For `REVIEW_REQUIRED`
or `UNKNOWN`, stop and review the catalog evidence with the database
administrator. Partitions, materialized views, collatable stored expressions, abnormal indexes and
non-index dependents of stale explicit collations can require object-specific work.

```bash
crm_release postgres-collation-repair
crm_release postgres-collation-check
crm_release status
```

Before stopping Web and Worker, repair checks two protected backup slots and measures available
space at the mounted backup filesystem. Upgrade requires one slot. Approval and the final capacity
check occur under the existing deployment locks. A blocked check emits `BACKUP_CAPACITY` with a
stable error code before service downtime. `backup-status` is read-only.

Repair stops Web and Worker, persists an encrypted backup, rebuilds indexes and checks constraints
before updating collation metadata in each eligible database. It repairs and test-clones
`template1` first, then repairs `postgres` and restores the exact pre-repair backup on the
reviewed cluster before rebuilding in `lumina_crm`. It compares database identity, migration
ledger, selected role privileges and key table counts, then persists and restores a distinct
post-repair backup. The archived receipt records both exact sets. Local readiness and public HTTPS must pass
after service restarts. Repeating repair with a healthy report performs no rebuild.

If repair stops, inspect `status`, the private maintenance log and the latest report. A `quiesce`
request precedes collation changes and `resume` can cancel it after proving database and application
identity. Later stages record template/index work, each exact backup restore and final
verification. Resolve the error, check that there are no lingering clients or temporary
databases, and run `crm_release resume` only at the recorded stage. An index stage can reattempt
that database while it remains unchanged and quiesced, or skip it if the metadata refresh already
committed. A failed index rebuild or constraint check leaves the metadata stale. If identity,
ledger or evidence disagrees, keep the pending request and services stopped for database review.

After collation and the backup/restore evidence are healthy, use the reviewed Docker Official
Image digest for `postgres:18.7-trixie`, linux/amd64. Read the patch index review below before
continuing. If repair was unnecessary and the local backup volume has no encrypted dump, run
the [existing backup unit](BACKUP_RESTORE.md) first.

```bash
read -r -p 'Reviewed Docker Official PostgreSQL 18.7 digest: ' pg_digest
[[ "$pg_digest" =~ ^sha256:[0-9a-f]{64}$ ]] && crm_release postgres-upgrade "$pg_digest"
crm_release postgres-collation-check
crm_release status
```

Before stopping application writes, upgrade checks collations, creates and drops a `template1`
probe, verifies the running schema and disk/backup prerequisites, and compares the live and
target glibc provider version, ICU libraries and locale data. Debian libc package revisions are
recorded separately. A provider, ICU or locale-data difference needs a separately reviewed rehearsal
on an isolated clone. Upgrade also restores the exact new encrypted backup before any container
replacement, verifies the original data directory and retains the old image for recovery. The
target must report 18.7 with the original volume, cluster, database OID, migration ledger, role
and row evidence, then pass a fresh collation and application-health check. Keep the pre-upgrade
backup protected until a later, post-upgrade backup passes `backup-verify` on the current database.

A handled pre-replacement failure with independently verified recovery archives
`FAILED_SERVICE_RESTORED` and exits nonzero. If the original container, image, volume, SQL identity,
health, migration ledger or operation state cannot be verified, the request stays pending. At
`replace`, resume can accept an already running candidate only when its image and database
evidence match. It never automatically restarts the old image. Preserve both images, backups,
the volume and the request for administrator recovery. Any use of the retained old image or a
separately restored volume requires approval. Database maintenance never overwrites the accepted
application receipt. The encrypted logical dump covers CRM contents. Preserve the protected
operator configuration for cluster-level roles and credential material.

[PostgreSQL ALTER COLLATION](https://www.postgresql.org/docs/18/sql-altercollation.html) ·
[ALTER DATABASE](https://www.postgresql.org/docs/18/sql-alterdatabase.html) ·
[REINDEX](https://www.postgresql.org/docs/18/sql-reindex.html) ·
[CREATE DATABASE](https://www.postgresql.org/docs/18/sql-createdatabase.html) ·
[Template databases](https://www.postgresql.org/docs/18/manage-ag-templatedbs.html)

### Index review

The tracked CRM schema defines the GIN `public.contacts_workspace_tags_idx` on the contact tag
array. Its GIN method merits review for the posting-tree and VACUUM fixes. The tracked definitions
show no unconstrained `bpchar` B-tree key or `gist_trgm_ops` definition. Check the actual database
catalog for locally created indexes before bringing traffic back where remediation is required.

```sql
SELECT DISTINCT format('%I.%I', n.nspname, i.relname) AS index_name,
       a.amname, pg_get_indexdef(i.oid) AS definition
FROM pg_index x
JOIN pg_class i ON i.oid = x.indexrelid
JOIN pg_namespace n ON n.oid = i.relnamespace
JOIN pg_am a ON a.oid = i.relam
CROSS JOIN LATERAL unnest(x.indclass) WITH ORDINALITY AS c(opclass, key)
JOIN pg_opclass o ON o.oid = c.opclass
JOIN pg_attribute ia ON ia.attrelid = i.oid AND ia.attnum = c.key
WHERE a.amname = 'gin'
   OR (a.amname = 'gist' AND o.opcname = 'gist_trgm_ops')
   OR (a.amname = 'btree' AND o.opcintype = 'bpchar'::regtype AND ia.atttypmod < 0)
ORDER BY 1;
```

After upgrading, reindex confirmed unconstrained `bpchar` and `gist_trgm_ops` indexes. Review
GIN and TOAST indexes for symptoms described in the patch notes and rebuild confirmed candidates
using an explicit, schema-qualified `REINDEX INDEX` in the approved window. The maintenance command
does not run REINDEX. Plan any required additional index work in a quiesced window. The CRM backup
uses full logical `pg_dump`. If the operator uses PostgreSQL incremental backups separately, take
a new full baseline after 18.7. [PostgreSQL 18.7 release notes](https://www.postgresql.org/docs/18/release-18-7.html)

## Historical V1 dependencies

The obsolete branch-specific V1 workflow is retired. The main CI still exercises historical
cross-version safety checks. Keep the Node-based first installation, installed V1 recovery
entrypoints and host maintenance helpers until the first production Bash release is accepted and
the installed unit dependencies have been checked. Keep a record of the accepted historical Git
commit and the installed units for administrator recovery.

## Source comparison

HunterAI commit `75db7e2a8dbc2f8e78bec4be654608af58713f70` dispatches `update` through `update_code` and `run_release` in `deploy/scripts/hunterai-production.sh`. Its release script locks, re-reads target code after Git updates, builds SHA-tagged images using Bake, verifies image metadata, backs up, runs the migration container, switches services, and checks readiness and running image IDs. Health's Node calls execute inside application containers. The Dockerfile owns Node and npm, and CI runs targeted shell tests. Failed acceptance exits nonzero with diagnostics. Cleanup follows acceptance.

CRM adopts that sequence and uses fast-forward Git, its existing Rootless daemon and BuildKit, the encrypted CRM backup command, its forward-schema evidence and its release-health policy. The routine command omits the old npm admission, Bootstrap/Controller handoff, Host Contract, maintenance-bundle installation and `adopt-runtime` procedures. The V1 sources remain available for historical recovery and separate provisioning. See [historical V1 operations](DEPLOYMENT.md).
