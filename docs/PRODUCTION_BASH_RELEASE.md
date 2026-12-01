# Lumina CRM Bash production release

Daily release from the server

```bash
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh
```

The command fast-forwards clean `main` to the fetched `origin/main` and runs the target's release code with the original CRM locks held. It runs the Docker verification stage and builds both images. The accepted operations image backs up the database before any migration. An unchanged schema can keep serving throughout the release. A schema change stops Web and Worker after the backup and keeps them stopped until the migration ledger exactly matches the new image. Then CRM verifies both running image IDs, container health, local application readiness and public HTTPS before recording acceptance.

The terminal shows both Git commits, BuildKit step progress and bounded progress notices during long operations. The private CRM release log has the complete build and task output. A timeout or terminal disconnect can leave a pending request or a named one-off container. Inspect those before resuming.

The v3.48.4 Bash entrypoint fast-forwards and sources the v3.48.5 release library in the same shell. The target library replaces its Docker wrapper before the first build or image-schema command.

This release uses the existing CRM Rootless socket, Docker client config, named BuildKit builder, Compose project, secrets, PostgreSQL container, volumes, and accepted deployment history. Bash, Git, Docker with Compose and Buildx, curl, jq, and standard Linux tools are the host requirements. The Dockerfile supplies the application toolchain. Existing host maintenance and historical request reconciliation remain administrator operations.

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

## PostgreSQL 18.7 maintenance

After accepting the current Bash release, schedule a maintenance window and obtain the reviewed
Docker Official `postgres:18.7-trixie` digest. Review the installed schema using the index inventory
below. If upgrading from before 18.6, also review the intervening PostgreSQL patch notes.

```bash
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh postgres-upgrade sha256:REVIEWED_DIGEST
```

The command reads `server_version_num` from the running database. An existing 18.7 database is
verified and skipped. For older 18.x releases the command checks the approved image, retains the old
local image under a rollback tag, stops Web and Worker, and performs the accepted encrypted backup.
It restores that exact archive into the disposable database used by the existing restore test. It
then checks `PG_VERSION` and `pg_control` on the named external volume and replaces only the PostgreSQL
container. The new server must read back 18.7 and the original system identifier, database OID,
migration ledger, extensions, CRM role checks and selected table counts. Web and Worker resume
after verification. The operation keeps the existing PostgreSQL 18 data directory and configuration.

If the command is interrupted, use `status` to locate the pending request. `resume` checks the
existing PostgreSQL service and completes verification or restores service on the unchanged old
container when replacement had not started. If replacement started and the original container
or candidate cannot be verified, preserve the PostgreSQL volume, both image IDs, the encrypted
archive and the request. Keep applications stopped. Have the database administrator reconcile the
existing container first or restore the verified archive into a separately provisioned volume with
the original roles and grants. The encrypted logical archive verifies recovery of the CRM database
contents. Cluster-level role configuration and credential material must also be recoverable from
the protected operator configuration. Any use of the retained old image or a restored volume
requires database-specific approval. Application rollback only changes Web and Worker.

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
