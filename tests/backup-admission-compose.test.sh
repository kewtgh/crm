#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")/.."

# Run with prebuilt v3.48.8 and candidate Operations images on a development daemon.
# The checkout/work path must be visible to the daemon at the same absolute path.
if (($# != 2)); then
  printf 'Usage: bash %s V3_48_8_OPERATIONS_IMAGE CANDIDATE_OPERATIONS_IMAGE\n' "$0" >&2
  exit 2
fi
legacy=$1 candidate=$2
source_dir=$PWD
docker_cli=$(command -v docker)
export DOCKER_HOST=unix:///var/run/docker.sock
unset DOCKER_CONTEXT COMPOSE_PROJECT_NAME COMPOSE_FILE COMPOSE_PROFILES
[[ "$("$docker_cli" info --format '{{.DockerRootDir}}')" == /var/lib/docker ]]
uuid() { cat /proc/sys/kernel/random/uuid; }
suffix=$(uuid); project="lumina-backup-qa-${suffix:0:8}"
repo_version=$(jq -er .version package.json)
for image in "$legacy" "$candidate"; do
  [[ "$("$docker_cli" image inspect --format '{{index .Config.Labels "com.lumina.crm.image-kind"}}|{{index .Config.Labels "com.lumina.crm.repository"}}' "$image")" == 'operations|kewtgh/crm' ]]
done
image_version() {
  "$docker_cli" run --rm --pull never --network none --entrypoint node "$1" -p 'require("/app/package.json").version'
}
[[ "$(image_version "$legacy")" == 3.48.8 && "$(image_version "$candidate")" == "$repo_version" ]]

umask 077
mkdir -p work
fixture=$(mktemp -d "$source_dir/work/backup-admission.XXXXXX")
log="$fixture/release.log" state="$fixture/state" secrets="$fixture/secrets" pending="$fixture/state/request.json"
prev_env="$fixture/previous.env" next_env="$fixture/candidate.env"
mkdir -p "$fixture/bin" "$state" "$secrets"
touch "$log"
subnet_octet=$((16#${suffix:0:2}))
cat >"$fixture/networks.yml" <<YAML
networks:
  backend:
    ipam:
      config: [{ subnet: 10.254.$subnet_octet.0/28 }]
  edge:
    internal: true
    ipam:
      config: [{ subnet: 10.254.$subnet_octet.16/28 }]
YAML

# Scope the actual Docker CLI calls. Service and entrypoint arguments pass through verbatim.
cat >"$fixture/bin/docker" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
args=() previous=''
for argument; do
  if [[ "$previous" == --project-name && "$argument" == lumina-crm ]]; then argument=$QA_PROJECT; fi
  if [[ "$previous" == --name && "$argument" == lumina-crm-release-* ]]; then argument="$QA_PROJECT-${argument#lumina-crm-}"; fi
  args+=("$argument")
  if [[ "$previous" == -f ]]; then args+=(-f "$QA_NETWORKS"); fi
  previous=$argument
done
exec "$QA_DOCKER_CLI" "${args[@]}"
SH
chmod 0700 "$fixture/bin/docker"
clean_env=(env -i "PATH=$fixture/bin:$PATH" "HOME=$HOME" "DOCKER_HOST=$DOCKER_HOST"
  "QA_PROJECT=$project" "QA_DOCKER_CLI=$docker_cli" "QA_NETWORKS=$fixture/networks.yml")
docker_env=()
source deploy/libexec/production-release.sh
source deploy/libexec/postgres-maintenance.sh

pg_volume="$project-pg" object_volume="$project-objects" backup_volume="$project-backups"
write_env() {
  local image=$1
  printf '%s\n' "LUMINA_IMAGE=$image" "LUMINA_OPS_IMAGE=$image" "LUMINA_SECRETS_DIR=$secrets" \
    "LUMINA_POSTGRES_VOLUME=$pg_volume" "LUMINA_OBJECTS_VOLUME=$object_volume" "LUMINA_BACKUPS_VOLUME=$backup_volume" \
    "LUMINA_BACKEND_NETWORK=$project-backend" "LUMINA_EDGE_NETWORK=$project-edge"
}
write_env "$legacy" >"$prev_env"
compose_images "$prev_env" "$candidate" "$candidate" >"$next_env"
cleanup_fixture() {
  local rc=$? name owner
  trap - EXIT
  compose "$prev_env" down --timeout 10 >>"$log" 2>&1 || rc=1
  for name in "$pg_volume" "$object_volume" "$backup_volume"; do
    owner=$("$docker_cli" volume inspect --format '{{index .Labels "com.lumina.crm.qa"}}' "$name" 2>/dev/null) || continue
    if [[ "$owner" == "$project" ]]; then "$docker_cli" volume rm "$name" >>"$log" 2>&1 || rc=1; fi
  done
  if ((rc)); then tail -n 120 -- "$log" >&2; fi
  exit "$rc"
}
trap cleanup_fixture EXIT

for name in "$pg_volume" "$object_volume" "$backup_volume"; do
  "$docker_cli" volume create --label "com.lumina.crm.qa=$project" "$name" >/dev/null
  [[ "$("$docker_cli" volume inspect --format '{{index .Labels "com.lumina.crm.qa"}}' "$name")" == "$project" ]]
done
key=$(printf '01%.0s' {1..32}); storage_id=$(printf '%032x' 12)
password() { printf 'isolated-fixture-password-for-%s' "$1"; }
url() { printf 'postgresql://%s:%s@postgres:5432/lumina_crm' "$1" "$(password "$1")"; }
printf '%s\n' "$(password postgres)" >"$secrets/postgres-superuser-password.txt"
printf '%s\n' "DATABASE_ADMIN_URL=$(url postgres)" 'DATABASE_SSL=false' >"$secrets/database-bootstrap.env"
for role in APP SYSTEM WORKER MIGRATOR BACKUP; do printf 'CRM_%s_DB_PASSWORD=%s\n' "$role" "$(password "crm_${role,,}")"; done >>"$secrets/database-bootstrap.env"
printf '%s\n' "MIGRATION_DATABASE_URL=$(url crm_migrator)" 'DATABASE_SSL=false' >"$secrets/migration.env"
printf '%s\n' "BACKUP_DATABASE_URL=$(url crm_backup)" "BACKUP_ENCRYPTION_KEY=$key" "BACKUP_STORAGE_ID=$storage_id" \
  'BACKUP_MODE=local' 'BACKUP_LOCAL_ROOT=/var/lib/lumina-crm/backups' \
  'BACKUP_LOCAL_OBJECTS=true' 'BACKUP_OBJECTS_ROOT=/var/lib/lumina-crm/objects' >"$secrets/backup.env"
printf '%s\n' "RESTORE_DATABASE_ADMIN_URL=$(url postgres)" "BACKUP_ENCRYPTION_KEY=$key" "BACKUP_STORAGE_ID=$storage_id" \
  'BACKUP_LOCAL_ROOT=/var/lib/lumina-crm/backups' 'RESTORE_REQUIRE_LOCAL_OBJECTS=true' >"$secrets/restore.env"
touch "$secrets/production.env" "$secrets/worker.env" "$secrets/bootstrap-admin.env"
chmod 0444 "$secrets"/*
"$docker_cli" run --rm --pull never --network none --user 0:0 --entrypoint sh \
  -v "$backup_volume:/fixture-backups" -v "$object_volume:/fixture-objects" "$candidate" -ec '
    printf "%s\n" "$1" >/fixture-backups/.lumina-crm-backup-storage
    printf "synthetic object\n" >/fixture-objects/fixture.txt
    chmod 0444 /fixture-backups/.lumina-crm-backup-storage /fixture-objects/fixture.txt
    chown -R 10001:10001 /fixture-backups /fixture-objects
  ' sh "$storage_id"

compose "$prev_env" up -d --no-deps --pull never --wait --wait-timeout 45 postgres >>"$log" 2>&1
one_off "$prev_env" db-bootstrap 90s
one_off "$prev_env" migrate 120s
one_off "$next_env" migration-verify 60s
envfile=$next_env
id=$(postgres_container "$envfile"); volume=$(postgres_data_volume)
context=$(postgres_backup_context)
schema=$(database_schema "$next_env")
[[ "$volume" == "$pg_volume" && "$schema" == "$(image_schema "$legacy")" ]]
[[ "$schema" == "$(image_schema "$candidate" "$(jq -r .count <<<"$schema")")" ]]
jq -e '.serverVersion == 180007' <<<"$context" >/dev/null

last_output() { tail -c "+$(($1 + 1))" -- "$log"; }
make_backup() {
  local offset
  offset=$(stat -c %s -- "$log")
  one_off "$1" backup 90s || return "$?"
  last_output "$offset" | sed -n 's/^BACKUP_FILE=\(lumina-crm-[0-9]\{8\}T[0-9]\{6\}Z\.dump\.enc\)$/\1/p'
}
timestamp() {
  local stamp=${1#lumina-crm-}
  printf '%s-%s-%sT%s:%s:%sZ\n' "${stamp:0:4}" "${stamp:4:2}" "${stamp:6:2}" "${stamp:9:2}" "${stamp:11:2}" "${stamp:13:2}"
}
status_json() { sed -n 's/^BACKUP_CAPACITY=//p'; }
expect_blocked() {
  local code=$1 actual=0 reply
  shift
  reply=$(backup_control "$@") || actual=$?
  [[ "$actual" == 1 ]]
  status_json <<<"$reply" | jq -es --arg code "$code" 'length == 1 and (.[0] | .status == "BLOCKED" and .code == $code and .exitCode == 1 and (.summary | length > 0))' >/dev/null
  printf 'PASS %s rc=%s\n' "$code" "$actual"
}

transition=$(backup_protected=1 make_backup "$prev_env"); sleep 1
collation_after=$(backup_protected=1 make_backup "$prev_env"); sleep 1
upgrade=$(backup_protected=1 make_backup "$prev_env")
[[ "$transition" < "$collation_after" && "$collation_after" < "$upgrade" ]]
backup_control check 0 0 | status_json | jq -e '.status=="READY" and .complete==3 and .protected==3 and all(.sets[]; .protection=="legacy")' >/dev/null
expect_blocked BACKUP_RETENTION_SLOTS_PROTECTED check 1 0
offset=$(stat -c %s -- "$log")
if one_off "$prev_env" backup 90s; then exit 1; fi
last_output "$offset" | grep -F BACKUP_RETENTION_SLOTS_PROTECTED >/dev/null
printf 'PASS v3.48.8 backup produced three encrypted legacy sets and refused a fourth protected slot\n'

# Synthetic archived request facts refer to the actual backups, current disposable database and legacy image.
accepted_commit=c82777448f52d6d6798bdb35e345b2adb8697332
accepted_ops=$("$docker_cli" image inspect --format '{{.Id}}' "$legacy")
request=$(uuid); deployment="${transition:11:16}-00000000"
jq -n --arg request "$request" --arg deployment "$deployment" --arg commit "$accepted_commit" --arg image "$accepted_ops" \
  --arg file "$transition" '{entrypoint:"bash",mode:"deploy",stage:"accept",requestId:$request,deploymentId:$deployment,
    targetCommit:$commit,targetOpsId:$image,preReleaseBackup:{file:$file,operationsCommit:$commit,operationsImageId:$image,
    mode:"local",validation:"authenticated-archives-only",result:"COMPLETE"}}' >"$state/request-$deployment.json"
jq --arg at "$(timestamp "$transition")" '. + {stage:"finished",result:"SUCCESS",applicationAccepted:true,
  finalizationComplete:true,requestArchived:true,finishedAt:$at}' "$state/request-$deployment.json" >"$state/$deployment.json"
jq -n --argjson ctx "$context" --arg commit "$accepted_commit" '{entrypoint:"bash",stage:"verified",result:"SUCCESS",
  volume:$ctx.volume,acceptedCommit:$commit,targetCommit:$commit,original:$ctx,snapshot:$ctx}' >"$state/maintenance-fixture.json"
request=$(uuid)
jq --arg id "$request" --arg after "$collation_after" --arg at "$(timestamp "$collation_after")" '. + {
  mode:"postgres-collation-repair",requestId:$id,beforeBackup:"lumina-crm-20000101T000000Z.dump.enc",afterBackup:$after,completedAt:$at}' \
  "$state/maintenance-fixture.json" >"$state/request-$request.json"
request=$(uuid)
jq --arg id "$request" --arg file "$upgrade" --arg at "$(timestamp "$upgrade")" '. + {
  mode:"postgres-upgrade",requestId:$id,backup:$file,completedAt:$at}' "$state/maintenance-fixture.json" >"$state/request-$request.json"

admission=$(release_backup_capacity "$next_env")
status_json <<<"$admission" | jq -es 'length==2 and all(.[]; .status=="READY" and .complete==3 and .protected==1 and .rotatable==2)' >/dev/null
sed -n 's/^BACKUP_PROTECTION_RELEASED=//p' <<<"$admission" | jq -es --arg transition "$transition" --arg collation "$collation_after" \
  'map(.file) | sort == ([$transition,$collation] | sort)' >/dev/null
printf 'PASS candidate Operations reconcile and check admitted the v3.48.8 release with its upgrade backup still protected\n'
sleep 1
accepted_backup=$(make_backup "$prev_env")
sleep 1
latest=$(make_backup "$next_env")
[[ "$upgrade" < "$accepted_backup" && "$accepted_backup" < "$latest" && ! -e "$pending" ]]
report=$(backup_control reconcile 1 0)
[[ "$report" != *BACKUP_PROTECTION_RELEASED=* ]]
status_json <<<"$report" | jq -e --arg upgrade "$upgrade" '.status=="READY" and .complete==3 and .protected==1 and
  ([.sets[] | select(.protected) | .file] == [$upgrade])' >/dev/null
printf 'PASS accepted and candidate backup commands wrote complete encrypted sets with retention held at three\n'

offset=$(stat -c %s -- "$log"); one_off "$next_env" restore-test 120s
last_output "$offset" | sed -n 's/^BACKUP_RESTORE_RECEIPT=//p' | jq -es --arg file "$latest" 'length==1 and .[0].file==$file and (.[0].identity | test("^[a-f0-9]{64}$"))' >/dev/null
offset=$(stat -c %s -- "$log"); restore_expected_cluster=$(jq -r .cluster <<<"$context") one_off "$next_env" restore-test 120s "$upgrade"
last_output "$offset" | sed -n 's/^BACKUP_RESTORE_RECEIPT=//p' | jq -es --arg file "$upgrade" 'length==1 and .[0].file==$file and (.[0].identity | test("^[a-f0-9]{64}$"))' >/dev/null
[[ "$(database_schema "$next_env")" == "$schema" && "$(postgres_backup_context)" == "$context" ]]
printf 'PASS restore-test restored the latest set and the specified older protected set, including encrypted objects\n'

expect_blocked BACKUP_STORAGE_INSUFFICIENT_SPACE check 1 999999999999999999
expect_blocked BACKUP_CONTAINER_COMMAND_ERROR invalid 1 0
write_env "$project:unavailable" >"$fixture/missing-image.env"
envfile="$fixture/missing-image.env" expect_blocked BACKUP_CONTAINER_START_FAILED check 1 0
cp "$secrets/backup.env" "$fixture/valid-backup.env"
change_secret() {
  sed "$1" "$fixture/valid-backup.env" >"$secrets/backup.tmp"
  chmod 0444 "$secrets/backup.tmp"
  mv -- "$secrets/backup.tmp" "$secrets/backup.env"
}
change_secret 's@BACKUP_LOCAL_ROOT=.*@BACKUP_LOCAL_ROOT=/fixture-storage-absent@'
expect_blocked BACKUP_STORAGE_NOT_READY check 1 0
change_secret 's/BACKUP_STORAGE_ID=.*/BACKUP_STORAGE_ID=00000000000000000000000000000000/'
expect_blocked BACKUP_STORAGE_MOUNT_NOT_VERIFIED check 1 0
change_secret '$a NODE_OPTIONS=fixture-private-value'
expect_blocked BACKUP_CONTAINER_EXECUTION_FAILED check 1 0
change_secret ''

for expected in UNREADABLE INVALID; do
  evidence_file="$fixture/evidence-$expected"
  if [[ "$expected" == UNREADABLE ]]; then mkdir -m 0755 "$evidence_file"; else printf 'malformed fixture evidence\n' >"$evidence_file"; chmod 0444 "$evidence_file"; fi
  offset=$(stat -c %s -- "$log"); rc=0
  backup_evidence=$evidence_file one_off "$next_env" backup 60s backup-state check || rc=$?
  [[ "$rc" == 1 ]]
  last_output "$offset" | status_json | jq -es --arg code "BACKUP_MAINTENANCE_EVIDENCE_$expected" 'length==1 and .[0].status=="BLOCKED" and .[0].code==$code' >/dev/null
  printf 'PASS BACKUP_MAINTENANCE_EVIDENCE_%s rc=%s\n' "$expected" "$rc"
done
printf 'PASS real Bash to Compose to Operations backup admission from v3.48.8 to v%s\n' "$repo_version"
