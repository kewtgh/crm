# Backup and restore-test runbook

This runbook applies to Lumina CRM Rootless Compose. `backup` receives only the read-only `crm_backup` URL.
`restore-test` has a separate administrator secret and never receives runtime or migration
credentials.

Run an on-demand encrypted backup:

```sh
sudo systemctl start lumina-crm-backup.service
sudo systemctl status lumina-crm-backup.service
```

Set `BACKUP_MODE=local` in `backup.env` for encrypted local persistence without S3. With
`BACKUP_MODE=local-and-s3`, or when the key is absent, successful upload is also required.
Database dumps use custom format. With `BACKUP_LOCAL_OBJECTS=true`, the matching object archive
must finish before the set is published. Plaintext stays in container temporary storage. The
encrypted files and `BACKUP_COMPLETE` are synced and published together in a timestamped directory.
`BACKUP_FILE` still reports the database basename. Webhook settings are optional and best-effort.

Run restore verification:

```sh
sudo systemctl start lumina-crm-restore-test.service
sudo systemctl status lumina-crm-restore-test.service
```

It decrypts into temporary storage, creates only `lumina_restore_<timestamp>_<pid>`, runs
`pg_restore --exit-on-error`, verifies auth/CRM/migration tables, terminates test connections, drops
the temporary database, and removes decrypted files. When `RESTORE_REQUIRE_LOCAL_OBJECTS=true`, it
also requires the same-timestamp `.objects.tar.enc`, verifies its AES-GCM tag, and performs a
read-only `tar --list` integrity pass. It never extracts or overwrites production objects. Cleanup
is attempted after success or failure. It never targets or overwrites `lumina_crm`.

The temporary database inherits `template1`. A template collation mismatch can stop restore
verification before any dump contents are restored. Follow the
[PostgreSQL collation and upgrade procedures](PRODUCTION_BASH_RELEASE.md#postgresql-collation-and-187-maintenance)
to check the cluster, repair indexes and validate the exact pre- and post-maintenance backups.
The Bash maintenance restore verifies the target cluster identity before creating the temporary database.

Remote lifecycle/retention belongs to the object provider. Keep the backup bucket/account/prefix
independent from runtime S3 storage. Never log encryption keys, access keys, or complete database
URLs. `BACKUP_RETENTION_DAYS` is the required provider lifecycle contract and notification value;
the application does not issue remote deletes.

## Local retention and protected sets

`BACKUP_LOCAL_RETENTION_HOURS=720` sets a 30-day age target (allowed range 24–8760 hours).
Keep at most three completed managed sets. Rotation starts after a new set is durable and
selects the oldest eligible set, prioritizing expired sets. Age alone never evicts any of the
last three sets. A short-lived staging or retirement directory can remain after interruption.
Review those hidden directories with the deployment lock held before manually cleaning them.

`PROTECTED` sets count toward the cap. The backup tool associates new maintenance protections
with the exact request and set ID. The old v3.48.8 marker is recognized only with a unique,
matching and verified archive. Unrecognized markers and sets with incomplete evidence stay protected.

| Recovery point | When it becomes eligible for rotation |
| --- | --- |
| One-time Local-only transition | The release was accepted and archived, and a newer complete backup has full restore evidence for this installation. |
| Before Collation repair | The repair is archived as successful, and its exact, fully restored post-repair backup is still present. |
| After Collation repair | A newer complete backup has full restore evidence for the same cluster, database and volume. |
| Before PostgreSQL upgrade | A complete backup taken after the successful upgrade was fully restored on the current server version by `backup-verify`. Restoring the pre-upgrade backup again does not release it. |

The release, PostgreSQL maintenance and explicit verification commands reconcile protection under
the existing shared locks. They record the governing request and replacement proof in the backup
manifest and private logs. Only eligible protection markers are removed. Normal complete-set
rotation handles any subsequent removal. Failed and pending operations retain protection.

Use `backup-status` for read-only counts, available storage, exact set names and protection reasons.
It also lists flat `.dump.enc` files that are outside automatic rotation because they lack completion
metadata. Keep the associated `.objects.tar.enc` files with them. After approved recovery review,
archive these legacy files as complete pairs and verify decryption and restore at the destination.

After a PostgreSQL upgrade, create a new backup and pass its exact `BACKUP_FILE` to `backup-verify`.
The routine restore timer still runs full restore tests. The explicit command records the proof
used to release the pre-upgrade recovery point.

```bash
crm_release() { sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh "$@"; }
crm_release backup-status
sudo systemctl start lumina-crm-backup.service
read -r -p 'Exact BACKUP_FILE from the completed post-upgrade backup: ' backup_file
crm_release backup-verify "$backup_file"
crm_release backup-status
```

## Updating from v3.48.8 with protected backups

Check `status` and reconcile any pending request using the accepted version. Keep the current
backup mode, encryption key, volume, and accepted image references. Use the normal pinned update
after the reviewed candidate is available on `origin/main`.

```bash
crm_release() { sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh "$@"; }
crm_release status
read -r -p 'Reviewed release SHA on origin/main: ' release_sha
[[ "$release_sha" =~ ^[a-f0-9]{40}$ ]] && crm_release update "$release_sha"
```

The update verifies candidate Operations and the live schema, reconciles eligible historic markers,
and rechecks one backup slot before calling the accepted v3.48.8 backup program. The accepted
image must still complete its regular encrypted backup before migration or service switching. The
earlier `LUMINA_LOCAL_BACKUP_TRANSITION_SHA` exception is unnecessary for this upgrade.

An unsuccessful admission prints `BACKUP_CAPACITY` with a cause code, a sanitized summary and
the original `exitCode`. When the command exits successfully and its report is missing or invalid,
the release still exits unsuccessfully. The private release log contains the container diagnostics.
`BACKUP_STORAGE_NOT_READY` describes an unavailable directory. `BACKUP_STORAGE_MOUNT_NOT_VERIFIED`
describes a failed storage identity check, and `BACKUP_STORAGE_INSUFFICIENT_SPACE` describes a
filesystem below the required capacity. Container command, startup and timeout failures use their
own codes.

`BACKUP_RETENTION_SLOTS_PROTECTED` means the release stopped while the current application was
still serving. Inspect the `BACKUP_CAPACITY` report and the matching private request archives.
With ambiguous evidence, leave the markers intact. If recovery review identifies an older terminal
set that can be released, preserve the whole set in a separately authorized archival location,
verify the copy by checksum and exact full restore, and document the request, exact filename and
replacement recovery evidence. Only with no pending request, all three existing locks held in
their normal order, and that review complete may an administrator explicitly release that one
marker. Keep the latest required pre-upgrade point protected. Retry the same pinned update so that
the accepted backup gate runs again.

## First deployment from the upload-required Operations image

Use the current backup volume for the first release. Schedule a maintenance window, inspect
`production.sh status`, reconcile any pending request using the existing runbook, and confirm the
active application is healthy. Keep both the backup and restore secrets, including the same
existing encryption key. These commands assume the installed secret directory is
`/etc/lumina-crm/secrets`. Verify that path against the accepted Compose environment first.

```bash
sudo systemctl stop lumina-crm-backup.timer lumina-crm-restore-test.timer
sudo systemctl is-active lumina-crm-backup.service lumina-crm-restore-test.service
sudoedit /etc/lumina-crm/secrets/backup.env /etc/lumina-crm/deploy.env
```

Wait for both services to be inactive. Set `BACKUP_MODE=local` and
`BACKUP_LOCAL_RETENTION_HOURS=720` in `backup.env`. Keep the database URL, local objects setting,
volume path and encryption key; unset the webhook settings if no remote notification is wanted.
In root-owned `deploy.env`, set `LUMINA_LOCAL_BACKUP_TRANSITION_SHA` to the full reviewed release
SHA already on `origin/main`. Run the normal entrypoint with that same pinned SHA:

```bash
read -r -p 'Reviewed release SHA: ' release_sha
[[ "$release_sha" =~ ^[a-f0-9]{40}$ ]] && sudo -Hu lumina-crm bash \
  /opt/lumina-crm/source/deploy/production.sh update "$release_sha"
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh status
```

The target release code uses the candidate Operations image once, after the image and accepted
schema checks. It requires explicit local mode and checks the authenticated dump and archive
structure before migration. The private release log and archived request identify the commit,
image ID and completed backup. This check does not create a database from `template1` and is not
a full restore. A known template collation mismatch still requires the repair below. If the
transition fails, keep the existing application running, inspect the log and follow normal
pending-request recovery. After acceptance, remove `LUMINA_LOCAL_BACKUP_TRANSITION_SHA`. Future
normal updates use the newly accepted Operations image. Start the backup timer after acceptance.

For a cluster with known collation drift, run `postgres-collation-check` then explicitly authorize
`postgres-collation-repair` using the [maintenance runbook](PRODUCTION_BASH_RELEASE.md#postgresql-collation-and-187-maintenance).
The repair still validates both exact encrypted backups by restoring to temporary databases. After
the maintenance request is terminal, check the protection and capacity report. Run the full restore-test service
and start the restore timer once it passes. Then follow the reviewed PostgreSQL 18.7 upgrade
procedure, which requires its own successful exact backup and full restore before replacement.

```bash
sudo systemctl start lumina-crm-backup.timer
sudo systemctl start lumina-crm-restore-test.service
sudo systemctl start lumina-crm-restore-test.timer
```

For an exact transition-set restore after collation repair, use the basename from the archived
request and the accepted image. Run only after checking that no request is pending.
If a failed release left the old application accepted, its restore selector only knows flat
backups. After request reconciliation and collation validation, use the verified candidate
Operations image from the private backup evidence for this one restore invocation. Check the
candidate tag and image ID against that evidence, then pass `LUMINA_OPS_IMAGE` as a process
environment override in the `env` command below. Keep accepted settings and image tags intact.

```bash
read -r -p 'Exact BACKUP_FILE to restore: ' backup_file
[[ "$backup_file" =~ ^lumina-crm-[0-9]{8}T[0-9]{6}Z\.dump\.enc$ ]] && \
sudo -Hu lumina-crm env DOCKER_HOST="unix:///run/user/$(id -u lumina-crm)/docker.sock" \
  DOCKER_CONFIG=/var/lib/lumina-crm/docker-config flock -n /var/lib/lumina-crm/deploy.lock \
  bash -ec 'test ! -e /var/lib/lumina-crm/deployments/request.json
    exec docker compose --project-name lumina-crm --profile ops \
      --env-file /var/lib/lumina-crm/deployments/compose.env \
      -f /opt/lumina-crm/source/compose.production.yml run -T --interactive=false \
      --rm --no-deps --pull never restore-test restore-test "$1"' bash "$backup_file"
```

## Move the active local backup volume to a verified disk

This is optional after the first release. Keep the existing volume until a new backup and full
restore from the new location pass. Use a persistent mount by filesystem UUID, verify the exact
mount and a different physical parent from PostgreSQL using `findmnt` and `lsblk`, and select a
new CRM-only directory under it. Do not create the directory before verifying the mounted device.

```bash
read -r -p 'Exact mounted backup disk path: ' backup_mount
findmnt --mountpoint "$backup_mount" --output TARGET,SOURCE,UUID,FSTYPE
lsblk -o NAME,PKNAME,UUID,FSTYPE,MOUNTPOINTS
```

Use the same CRM Rootless environment as `lumina-crm-backup.service`.

```bash
crm_docker() {
  sudo -Hu lumina-crm env DOCKER_HOST="unix:///run/user/$(id -u lumina-crm)/docker.sock" \
    DOCKER_CONFIG=/var/lib/lumina-crm/docker-config docker "$@"
}
crm_docker info --format '{{.DockerRootDir}} {{json .SecurityOptions}}'
state=/var/lib/lumina-crm/deployments
ops=$(sudo jq -er '.operationsImage' "$state/last-success.json")
volume=lumina-crm-backups-disk
backup_dir="$backup_mount/lumina-crm/sets"
```

Verify the device UUID and that `backup_dir` and the volume name are unused. Pause the two timers,
wait for backup/restore services to be inactive, and serialize cutover under the CRM admission,
deploy, and maintenance locks in that order. Recheck that no request is pending. Create a new
directory and volume only after these checks, and keep secrets and the old volume in place:

```bash
sudo install -d -m 0750 -o root -g lumina-crm "$backup_mount/lumina-crm"
sudo install -d -m 0700 -o lumina-crm -g lumina-crm "$backup_dir"
storage_id=$(openssl rand -hex 16)
printf '%s\n' "$storage_id" | sudo install -m 0444 /dev/stdin "$backup_dir/.lumina-crm-backup-storage"
crm_docker volume create --driver local --opt type=none --opt o=bind \
  --opt "device=$backup_dir" "$volume"
crm_docker run --rm --pull never --network none --read-only --user 0:0 \
  --cap-drop ALL --cap-add CHOWN --security-opt no-new-privileges \
  --mount "type=volume,src=$volume,dst=/backups" --entrypoint chown "$ops" 10001:10001 /backups
crm_docker run --rm --pull never --network none --read-only --user 10001:10001 \
  --cap-drop ALL --security-opt no-new-privileges \
  --mount "type=volume,src=$volume,dst=/backups" --entrypoint sh "$ops" \
  -ec 'test -r /backups/.lumina-crm-backup-storage; touch /backups/.write-probe; rm /backups/.write-probe'
```

If Rootless Docker cannot mount the volume or the UID 10001 probe fails, leave the current volume
configured and stop for review. On success, save private copies of the current Compose state and
settings. Set `LUMINA_BACKUPS_VOLUME=lumina-crm-backups-disk` in both `deploy.env` and the accepted
`deployments/compose.env`, without changing image references or the acceptance receipt. Set
`BACKUP_STORAGE_ID` to the generated value in `backup.env` and `restore.env`. Keep
`BACKUP_LOCAL_ROOT=/var/lib/lumina-crm/backups`. The marker is mandatory when configured and rejects
an absent or incorrect mount before writing. The dedicated path must only exist on the mounted disk.
Release the three locks, run the on-demand backup and restore above, and verify the new set's file
with `findmnt --target` against the expected device identity. Restart the timers after success. If
validation fails, restore the saved volume settings and restore the former storage ID settings under
the same locks. Preserve both volumes and the encryption key for recovery.

## Storage boundaries

[Release cleanup](PRODUCTION_STORAGE.md) measures the backup filesystem through the existing external
volume. Backup admission, protected-set reconciliation, retention and restore proof remain independent.
Never include objects, backup sets, WAL, volumes or keys in image or cache recovery. A separate mount
requires independent authorization, capacity, UUID, ownership, mount-loss and restore verification.
