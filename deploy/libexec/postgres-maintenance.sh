# PostgreSQL patch maintenance shares the release locks and pending-request guard.

postgres_sql() {
  local container=$1 query=$2 database=${3:-lumina_crm} mode=${4:-normal}
  local limit=60s options='-c lock_timeout=5s -c search_path=pg_catalog'
  case "$mode" in
    ro) options+=' -c default_transaction_read_only=on' ;;
    scan) options+=' -c default_transaction_read_only=on -c enable_indexscan=off -c enable_indexonlyscan=off -c enable_bitmapscan=off' ;;
    long) limit=600s; options+=' -c statement_timeout=540000' ;;
  esac
  release_command "$limit" "${clean_env[@]}" "${docker_env[@]}" docker exec "$container" sh -ec '
    export PGPASSWORD="$(cat /run/secrets/postgres_superuser_password)"
    export PGDATABASE="$1" PGOPTIONS="$2" PGAPPNAME=lumina-postgres-maintenance PGCONNECT_TIMEOUT=5
    exec psql -XqAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -c "$3"
  ' sh "$database" "$options" "$query" </dev/null 2>>"$log"
}

postgres_snapshot() {
  postgres_sql "$1" "
    SELECT jsonb_build_object(
      'cluster', (pg_control_system()).system_identifier::text,
      'database', (SELECT oid FROM pg_database WHERE datname = current_database()),
      'migrations', (SELECT jsonb_build_array(count(*), md5(string_agg(name || ':' || checksum, ',' ORDER BY name))) FROM app_meta.schema_migrations HAVING count(*) > 0),
      'extensions', (SELECT jsonb_object_agg(extname, extversion) FROM pg_extension),
      'roles', (SELECT jsonb_object_agg(rolname, jsonb_build_array(rolcanlogin, rolsuper, rolbypassrls, rolcreatedb,
          has_table_privilege(rolname, 'public.workspaces', 'SELECT'),
          has_table_privilege(rolname, 'public.contracts', 'INSERT'))) FROM pg_roles
        WHERE rolname IN ('crm_app','crm_system','crm_migrator','crm_worker','crm_backup') HAVING count(*) = 5),
      'rows', jsonb_build_array((SELECT count(*) FROM public.workspaces),
        (SELECT count(*) FROM app_auth.accounts), (SELECT count(*) FROM public.contracts))
    );" lumina_crm scan | jq -ceS 'select(.cluster and .database and .migrations and .extensions and .roles and .rows)'
}

postgres_container() {
  local id
  id=$(compose "$1" ps --all --quiet postgres 2>>"$log") || return 1
  [[ "$id" =~ ^[0-9a-f]{12,64}$ ]] || return 1
  printf '%s\n' "$id"
}

postgres_identity() {
  docker inspect --format '{{.Image}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql"}}{{.Type}}:{{.Name}}{{end}}{{end}}' "$1" 2>>"$log"
}

postgres_conflicts_clear() {
  local active
  active=$(docker ps -a --filter 'name=^/lumina-crm-release-' --format '{{.Names}}') && [[ -z "$active" ]] || return 1
  active=$(compose "$envfile" --profile ops ps --all --status running --quiet backup restore-test) && [[ -z "$active" ]] || return 1
  [[ "$(postgres_sql "$id" "
    SELECT NOT EXISTS (SELECT FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND
      (application_name LIKE 'lumina-postgres-maintenance%' OR application_name LIKE 'lumina-restore-%'))
      AND NOT EXISTS (SELECT FROM pg_database WHERE datname ~ '^lumina_(restore_[0-9]+_[0-9]+|collation_probe_[0-9a-f]{32})$');
  " lumina_crm ro)" == t ]]
}

postgres_writes_stopped() {
  local active
  active=$(compose "$envfile" ps --status running --quiet web worker) && [[ -z "$active" ]] || return 1
  [[ "$(postgres_sql "$id" "SELECT NOT EXISTS (SELECT FROM pg_stat_activity WHERE pid <> pg_backend_pid()
    AND backend_type IN ('client backend','walsender','logical replication worker')
    AND (datname IN ('template1','postgres','lumina_crm') OR backend_type <> 'client backend'));"
    lumina_crm ro)" == t ]]
}

postgres_schema_matches() {
  local actual expected
  expected=$(image_schema "$app_id") && actual=$(database_schema "$envfile") && [[ "$actual" == "$expected" ]]
}

postgres_data_volume() {
  compose "$envfile" config --format json 2>>"$log" | jq -er '
    select(.services.postgres.environment.PGDATA == "/var/lib/postgresql/18/docker")
    | (.services.postgres.volumes[] | select(.type == "volume" and .target == "/var/lib/postgresql") | .source) as $mount
    | .volumes[$mount] | select(.external == true) | .name | select(test("^[a-zA-Z0-9_.-]+$"))'
}

postgres_disk_gate() {
  local slots=${1:-1} backups mount free database_bytes
  backups=$(compose "$envfile" --profile ops config --format json 2>>"$log" | jq -er '
    (.services.backup.volumes[] | select(.type=="volume" and .target=="/var/lib/lumina-crm/backups").source) as $backup
    | .volumes[$backup] | select(.external==true).name | select(test("^[a-zA-Z0-9_.-]+$"))') || return 1
  database_bytes=$(postgres_sql "$id" "SELECT sum(pg_database_size(oid))::bigint FROM pg_database
    WHERE datname IN ('lumina_crm','postgres','template0','template1')" lumina_crm ro) || return 1
  [[ "$database_bytes" =~ ^[1-9][0-9]{0,16}$ ]] || return 1
  mount=$(docker volume inspect --format '{{.Mountpoint}}' "$volume" 2>>"$log") || return 1
  [[ "$mount" == /var/lib/lumina-crm/docker/volumes/*/_data && -d "$mount" &&
    "$(realpath -e -- "$mount")" == "$mount" ]] || return 1
  free=$(df -B1 --output=avail -- "$mount" 2>>"$log" | awk 'NR==2 {print $1}') || return 1
  [[ "$free" =~ ^[0-9]{1,17}$ ]] && (( free >= 1073741824 + 4 * database_bytes )) || return 1
  # The Operations check measures the filesystem from inside the mounted backup service.
  backup_minimum_bytes=$((1073741824 + 4 * database_bytes * slots))
  backup_volume=$backups
}

postgres_backup_context() {
  postgres_sql "$id" "SELECT jsonb_build_object('cluster',(pg_control_system()).system_identifier::text,
    'database',(SELECT oid::text FROM pg_database WHERE datname=current_database()),
    'serverVersion',current_setting('server_version_num')::integer)" lumina_crm ro |
    jq -ceS --arg volume "$volume" 'select(.cluster and .database and .serverVersion) | .volume=$volume'
}

backup_evidence_records() {
  local file name terminal summary
  for file in "$state"/request-*.json "$state"/backup-restore-*.json; do
    name=${file##*/}
    [[ "$name" =~ ^request-([0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}|[a-f0-9-]{36})\.json$ ||
       "$name" =~ ^backup-restore-[a-f0-9-]{36}\.json$ ]] || continue
    [[ -e "$file" || -L "$file" ]] || continue
    if [[ ! -f "$file" || -L "$file" || ! -O "$file" ]]; then printf '%s\n' '{"unavailable":true}'; continue; fi
    if [[ "$name" == backup-restore-* ]]; then
      jq -ce --arg name "$name" '{name:$name,restore:{protocol,verificationId,result,file,identity,cluster,database,volume,serverVersion,verifiedAt}}' "$file" 2>>"$log" ||
        printf '%s\n' '{"unavailable":true}'
      continue
    fi
    terminal=null
    if [[ "$name" =~ ^request-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}\.json$ ]]; then
      summary="$state/${name#request-}"
      if [[ -f "$summary" && ! -L "$summary" && -O "$summary" ]]; then
        terminal=$(jq -ce '{mode,stage,result,applicationAccepted,finalizationComplete,requestArchived,
          deploymentId,requestId,targetCommit,targetOpsId,finishedAt}' "$summary" 2>>"$log") || terminal=null
      fi
    fi
    jq -ce --arg name "$name" --argjson terminal "$terminal" '{name:$name, terminal:$terminal,
      request: ({entrypoint,mode,stage,result,requestId,deploymentId,completedAt,volume,targetCommit,acceptedCommit,targetOpsId,
        beforeBackup,beforeBackupId,afterBackup,afterBackupId,backup,backupId,preReleaseBackup,
        original:(.original|{cluster,database}),snapshot:(.snapshot|{cluster,database})})}' "$file" 2>>"$log" ||
      printf '%s\n' '{"unavailable":true}'
  done
}

backup_capacity_blocked() {
  local code=$1 rc=$2 report=${3:-'{}'} summary blocked
  case "$code" in
    BACKUP_CONTAINER_COMMAND_ERROR) summary='The Operations entrypoint rejected the backup-state command.' ;;
    BACKUP_CONTAINER_START_FAILED) summary='Compose could not start the backup-state process.' ;;
    BACKUP_CONTAINER_TIMED_OUT) summary='The backup-state command exceeded its execution time limit.' ;;
    BACKUP_CONTAINER_EXECUTION_FAILED) summary='The backup-state process failed while running.' ;;
    BACKUP_MAINTENANCE_EVIDENCE_UNREADABLE) summary='The backup admission evidence could not be prepared or read.' ;;
    BACKUP_MAINTENANCE_EVIDENCE_INVALID) summary='The backup admission evidence has an invalid format.' ;;
    BACKUP_CAPACITY_REPORT_MISSING) summary='The backup-state command returned no capacity report.' ;;
    BACKUP_CAPACITY_REPORT_INVALID) summary='The capacity report could not be read or did not match the command outcome.' ;;
    BACKUP_STORAGE_NOT_READY|BACKUP_LOCAL_ROOT_MUST_BE_ABSOLUTE) summary='The backup storage directory is unavailable.' ;;
    BACKUP_STORAGE_MOUNT_NOT_VERIFIED) summary='The backup storage identity could not be verified.' ;;
    BACKUP_RETENTION_SLOTS_PROTECTED) summary='Protected backup sets leave too few slots for this operation.' ;;
    BACKUP_STORAGE_INSUFFICIENT_SPACE) summary='The backup filesystem has insufficient available space.' ;;
    BACKUP_MAINTENANCE_CONTEXT_UNVERIFIED) summary='The current database and volume could not be verified.' ;;
    BACKUP_PROTECTION_PENDING_REQUEST) summary='A pending request prevents backup protection reconciliation.' ;;
    *) summary='A backup state safety check blocked the operation.' ;;
  esac
  if blocked=$(jq -c --arg code "$code" --arg summary "$summary" --argjson exitCode "$rc" \
      '. + {status:"BLOCKED",code:$code,exitCode:$exitCode,summary:$summary}' <<<"$report"); then
    printf 'BACKUP_CAPACITY=%s\n' "$blocked"
  fi
  return "$((rc == 0 ? 1 : rc))"
}

backup_control() (
  local operation=$1 slots=$2 minimum=$3 context evidence pending_request=false offset output report code rc=0
  context=$(postgres_backup_context) || {
    backup_capacity_blocked BACKUP_MAINTENANCE_CONTEXT_UNVERIFIED "$?"; return "$?"
  }
  [[ ! -e "$pending" && ! -L "$pending" ]] || pending_request=true
  evidence=$(mktemp "$state/.backup-evidence.XXXXXX" 2>>"$log") || {
    backup_capacity_blocked BACKUP_MAINTENANCE_EVIDENCE_UNREADABLE "$?"; return "$?"
  }
  trap 'rm -f -- "$evidence"' EXIT
  { backup_evidence_records | jq -cs --argjson context "$context" --argjson slots "$slots" --arg minimum "$minimum" \
      --argjson pending "$pending_request" '{context:$context,requiredSlots:$slots,minimumBytes:$minimum,
        pending:$pending,evidenceUnavailable:any(.[]; .unavailable),
        archives:map(select(.request)),restores:map(select(.restore))}' >"$evidence" && chmod 0444 "$evidence"; } 2>>"$log" || {
    backup_capacity_blocked BACKUP_MAINTENANCE_EVIDENCE_UNREADABLE "$?"; return "$?"
  }
  offset=$(stat -c %s -- "$log" 2>>"$log") || {
    backup_capacity_blocked BACKUP_CAPACITY_REPORT_INVALID "$?"; return "$?"
  }
  LC_ALL=C release_trace_timeout=1 backup_evidence=$evidence one_off "$envfile" backup 60s backup-state "$operation" || rc=$?
  output=$(tail -c "+$((offset + 1))" -- "$log" 2>>"$log") || {
    backup_capacity_blocked BACKUP_CAPACITY_REPORT_INVALID "$rc"; return "$?"
  }
  if ((rc == 124)) || { ((rc == 137)) && grep -Eq '^timeout: sending signal (TERM|KILL) to command' <<<"$output"; }; then
    backup_capacity_blocked BACKUP_CONTAINER_TIMED_OUT "$rc"; return "$?"
  fi
  if ((rc != 0)) && grep -Fxq 'Error: LUMINA_CONTAINER_COMMAND_NOT_ALLOWED' <<<"$output"; then
    backup_capacity_blocked BACKUP_CONTAINER_COMMAND_ERROR "$rc"; return "$?"
  fi
  if ! grep -q '^BACKUP_CAPACITY=' <<<"$output"; then
    code=BACKUP_CAPACITY_REPORT_MISSING
    if ((rc != 0)); then
      code=BACKUP_CONTAINER_START_FAILED
      if grep -Fxq 'BACKUP_STATE_STARTED=1' <<<"$output"; then code=BACKUP_CONTAINER_EXECUTION_FAILED; fi
    fi
    backup_capacity_blocked "$code" "$rc"; return "$?"
  fi
  report=$(sed -n 's/^BACKUP_CAPACITY=//p' <<<"$output" |
    jq -ces --argjson slots "$slots" --arg minimum "$minimum" '
      def count: type == "number" and . >= 0 and . == floor;
      select(length == 1) | .[0] | select(type == "object") |
      select((.status == "BLOCKED" and (.code | type == "string" and test("^BACKUP_[A-Z_]+$"))) or
        (.status == "READY" and .code == null and .requiredSlots == $slots and .minimumBytes == $minimum
          and (.limit | count) and .limit > 0 and (.protected | count) and (.rotatable | count)
          and .protected + $slots <= .limit and .complete == .protected + .rotatable
          and (.sets | type == "array") and (.sets | length) == .complete
          and (.freeBytes | type == "string" and test("^[0-9]+$"))))' 2>>"$log") || {
    backup_capacity_blocked BACKUP_CAPACITY_REPORT_INVALID "$rc"; return "$?"
  }
  if [[ "$(jq -r .status <<<"$report")" == READY ]]; then
    if ((rc != 0)); then backup_capacity_blocked BACKUP_CONTAINER_EXECUTION_FAILED "$rc"; return "$?"; fi
  elif ((rc == 0)); then
    backup_capacity_blocked BACKUP_CAPACITY_REPORT_INVALID "$rc"; return "$?"
  else
    sed -n '/^BACKUP_PROTECTION_RELEASED=/p' <<<"$output"
    backup_capacity_blocked "$(jq -r .code <<<"$report")" "$rc" "$report"; return "$?"
  fi
  sed -n '/^BACKUP_PROTECTION_RELEASED=/p' <<<"$output"
  printf 'BACKUP_CAPACITY=%s\n' "$report"
)

postgres_backup_preflight() {
  local slots=$1 mode=${2:-prepare}
  if ! postgres_disk_gate "$slots"; then
    printf '%s\n' 'BACKUP_CAPACITY={"status":"BLOCKED","code":"BACKUP_STORAGE_OR_DATABASE_SPACE_UNVERIFIED"}'
    return 1
  fi
  if [[ "$mode" == prepare ]]; then backup_control reconcile "$slots" "$backup_minimum_bytes" || return "$?"; fi
  backup_control check "$slots" "$backup_minimum_bytes"
}

postgres_record_restore() {
  local file=$1 before after offset evidence verification
  before=$(postgres_backup_context) || return 1
  offset=$(stat -c %s -- "$log") || return 1
  postgres_restore_backup "$file" || return 1
  after=$(postgres_backup_context) && [[ "$before" == "$after" ]] || return 1
  evidence=$(tail -c "+$((offset + 1))" -- "$log" | sed -n 's/^BACKUP_RESTORE_RECEIPT=//p' |
    jq -ces --arg file "$file" 'select(length == 1) | .[0] | select(.file==$file and (.identity | test("^[a-f0-9]{64}$")))') || return 1
  verification=$(cat /proc/sys/kernel/random/uuid) || return 1
  evidence=$(jq -ce --argjson context "$before" --arg id "$verification" --arg at "$(date -u +%FT%TZ)" '
    . + $context + {protocol:1,verificationId:$id,result:"FULL_RESTORE_VERIFIED",verifiedAt:$at}' <<<"$evidence") || return 1
  durable_write "$state/backup-restore-$verification.json" "$evidence"
  printf 'BACKUP_RESTORE_VERIFIED=%s\n' "$evidence"
}

postgres_existing_backup() {
  docker run --rm --pull never --network none --read-only \
    --mount "type=volume,src=$backup_volume,dst=/backups,readonly" --entrypoint sh "$ops" -ec '
      for file in /backups/lumina-crm-*.dump.enc /backups/lumina-crm-*/lumina-crm-*.dump.enc; do
        [ -f "$file" ] && [ ! -L "$file" ] && [ -r "$file" ] && [ -s "$file" ] || continue
        directory=${file%/*}
        if [ "$directory" != /backups ]; then
          [ -f "$directory/BACKUP_COMPLETE" ] && [ ! -L "$directory" ] || continue
          [ "${directory##*/}.dump.enc" = "${file##*/}" ] || continue
        fi
        if printf "%s\n" "${file##*/}" | grep -Eq "^lumina-crm-[0-9]{8}T[0-9]{6}Z\.dump\.enc$"; then exit 0; fi
      done
      exit 1' </dev/null >>"$log" 2>&1
}

postgres_backup() {
  local offset request output
  request=$(jq -er '.requestId | select(test("^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$"))' <<<"$journal") || return 1
  offset=$(stat -c %s -- "$log") || return 1
  backup_protected=1 backup_request=$request one_off "$envfile" backup 3600s || return 1
  output=$(tail -c "+$((offset + 1))" -- "$log") || return 1
  backup=$(sed -n 's/^BACKUP_FILE=\(lumina-crm-[0-9]\{8\}T[0-9]\{6\}Z\.dump\.enc\)$/\1/p' <<<"$output") || return 1
  backup_set_id=$(sed -n 's/^BACKUP_SET_ID=\([a-f0-9-]\{36\}\)$/\1/p' <<<"$output") || return 1
  [[ "$backup" =~ ^lumina-crm-[0-9]{8}T[0-9]{6}Z\.dump\.enc$ &&
    "$backup_set_id" =~ ^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$ ]]
}

postgres_restore_backup() {
  local cluster
  cluster=$(postgres_sql "$id" 'SELECT (pg_control_system()).system_identifier' lumina_crm ro) &&
    [[ "$cluster" =~ ^[0-9]+$ ]] || return 1
  restore_expected_cluster=$cluster one_off "$envfile" restore-test 7200s "$1" && postgres_conflicts_clear
}

postgres_original_matches() {
  local present evidence
  present=$(postgres_container "$envfile") && [[ "$present" == "$(jq -r '.oldContainer' <<<"$journal")" ]] &&
    [[ "$(postgres_identity "$present")" == "$(jq -r '.oldImage' <<<"$journal")|running|healthy|volume:$volume" ]] || return 1
  evidence=$(postgres_snapshot "$present") || return 1
  # Older quiesce receipts did not store SQL evidence. Only an explicit legacy
  # resume may use the original container/volume and the live schema proof.
  if [[ "$(jq -r '.original != null' <<<"$journal")" == true ]]; then
    [[ "$(jq -cS 'del(.rows)' <<<"$evidence")" == "$(jq -cS '.original | del(.rows)' <<<"$journal")" ]] || return 1
  else
    [[ "${1:-}" == legacy-resume ]] || return 1
  fi
  postgres_conflicts_clear && postgres_schema_matches
}

postgres_start_application() {
  local next_env=$envfile target_version
  target_version=$(jq -er '.version' <<<"$previous") || return 1
  phase 'Starting accepted Web and Worker and checking readiness'
  wait_for_application "$envfile" && running_images_match "$envfile" "$app" "$app_id" &&
    readiness "$target_version" | jq -e '.checks.environment and .checks.auth and .checks.database and .checks.workers' >/dev/null &&
    public_readiness
}

postgres_finish() {
  local request
  request=$(jq -er '.requestId | select(test("^[0-9a-f-]{36}$"))' <<<"$journal")
  [[ ! -e "$state/request-$request.json" && ! -L "$state/request-$request.json" ]] || die 'The maintenance archive already exists.'
  journal=$(jq -ce --arg completed "$(date -u +%FT%TZ)" --arg result "$1" '
    .completedAt=$completed | .result=$result' <<<"$journal")
  durable_write "$pending" "$journal"
  mv -T -- "$pending" "$state/request-$request.json"
  sync "$state"
}

postgres_locale_runtime() {
  local probe='
    getconf GNU_LIBC_VERSION
    locales=$(LC_ALL=C locale -a)
    test -n "$locales"
    printf "%s\n" "$locales" | LC_ALL=C sort
    dpkg-query -W -f='"'"'${Package}=${Version}\n'"'"' libc6 libc-bin locales "libicu[0-9]*"
    for p in /usr/lib/locale/locale-archive /usr/lib/locale/*/LC_COLLATE /usr/lib/locale/*/LC_CTYPE; do
      if test -f "$p"; then sha256sum "$p"; fi
    done
    for p in /usr/lib/*/libicudata.so.[0-9]* /usr/lib/*/libicui18n.so.[0-9]* /usr/lib/*/libicuuc.so.[0-9]*; do
      if test -f "$p"; then sha256sum "$p"; fi
    done'
  if [[ "$1" == live ]]; then
    docker exec "$2" sh -ec "$probe" 2>>"$log"
  else
    docker run --rm --pull never --network none --read-only --platform linux/amd64 --entrypoint sh "$2" \
      -ec "$probe" </dev/null 2>>"$log"
  fi
}

postgres_locale_compatible() {
  # Log Debian packaging revisions separately from the provider version that
  # PostgreSQL uses, the installed locale data and the ICU libraries.
  local live candidate
  live=$(sed -E '/^(libc6|libc-bin|locales)=/d' <<<"$1") || return 1
  candidate=$(sed -E '/^(libc6|libc-bin|locales)=/d' <<<"$2") || return 1
  [[ -n "$live" && "$live" == "$candidate" ]]
}

postgres_upgrade_quiesce() {
  upgrade_failure=stop
  compose "$envfile" stop web worker </dev/null >>"$log" 2>&1 && postgres_writes_stopped || return 1
  upgrade_failure=snapshot
  snapshot=$(postgres_snapshot "$id") || return 1
  phase 'Creating and restoring the exact encrypted pre-upgrade backup'
  upgrade_failure=backup
  postgres_backup || return 1
  journal=$(jq -ce --arg file "$backup" --arg set "$backup_set_id" '.backup=$file | .backupId=$set' <<<"$journal") || return 1
  durable_write "$pending" "$journal" || return 1
  upgrade_failure=restore
  postgres_restore_backup "$backup" || return 1
  upgrade_failure=identity
  postgres_original_matches && postgres_writes_stopped && [[ "$(postgres_snapshot "$id")" == "$snapshot" ]] || return 1
  upgrade_failure=volume
  docker run --rm --pull never --network none --read-only \
    --mount "type=volume,src=$volume,dst=/data,readonly" --entrypoint sh "$new_id" \
    -ec 'test "$(cat /data/18/docker/PG_VERSION)" = 18 && test -s /data/18/docker/global/pg_control' </dev/null >>"$log" 2>&1 || return 1
  upgrade_failure=override
  pg_override=$(mktemp "$state/.postgres.XXXXXX") || return 1
  jq -cn --arg image "$reference" '{services:{postgres:{image:$image}}}' >"$pg_override"
}

postgres_maintenance() {
  local envfile="$state/compose.env" accepted="$state/last-success.json"
  local log id identity volume old_id new_id version previous app app_id ops commit backup snapshot captured reference progress journal
  local original upgrade_failure live_locale candidate_locale mode
  local backup_volume backup_set_id backup_minimum_bytes
  exec 5>&2
  if [[ "$action" == postgres-collation-check ]]; then
    local report
    log=/dev/null
    id=$(postgres_container "$envfile") || die 'The configured PostgreSQL service could not be found.'
    if ! report=$(postgres_collation_report "$id"); then
      printf 'COLLATION_REPORT={"protocol":1,"status":"UNKNOWN","reason":"catalog_unavailable"}\n'
      die 'Could not read PostgreSQL collation evidence.'
    fi
    postgres_show_collation "$report"
    if ! jq -e '.status=="HEALTHY"' <<<"$report" >/dev/null; then return 2; fi
    return 0
  fi
  mkdir -p -- "$log_root"
  log=$(mktemp "$log_root/postgres-maintenance.XXXXXXXX.log")
  trap 'rc=$?; if [[ -n "${pg_override:-}" ]]; then rm -f -- "$pg_override"; fi; printf "CRM PostgreSQL: exit %d after %ds\n" "$rc" "$SECONDS" >&5' EXIT
  phase "PostgreSQL maintenance log $log"
  previous=$(jq -ce 'select(type == "object")' "$accepted")
  commit=$(jq -er '.commit' <<<"$previous")
  app=$(jq -er '.currentImage' <<<"$previous")
  ops=$(jq -er '.operationsImage' <<<"$previous")
  app_id=$(image_id "$app" "$commit") || die 'The accepted application image is unavailable.'
  image_id "$ops" "$commit" operations >/dev/null || die 'The accepted operations image is unavailable.'
  [[ "$commit" == "$head" ]] || die 'First accept the current Bash application release.'
  [[ "$(compose_images "$envfile" "$app" "$ops")" == "$(cat "$envfile")" ]] ||
    die 'The accepted Compose environment changed.'
  id=$(postgres_container "$envfile") || die 'The existing CRM PostgreSQL service was not found.'
  identity=$(postgres_identity "$id")
  volume=$(postgres_data_volume)
  [[ "$identity" == *"|running|healthy|volume:$volume" ]] || die 'The existing PostgreSQL service or its volume needs administrator recovery.'
  version=$(postgres_sql "$id" 'SHOW server_version_num')
  [[ "$version" =~ ^18[0-9]{4}$ ]] || die 'The live CRM database must be on PostgreSQL major version 18.'
  phase "Live PostgreSQL server_version_num $version"
  postgres_conflicts_clear || die 'Database maintenance, backup, restore, or a temporary database needs reconciliation.'
  if [[ "$action" != resume && "$action" != backup-status ]]; then
    [[ ! -e "$pending" && ! -L "$pending" ]] || die 'A request is pending. Inspect status before continuing.'
  fi
  if [[ "$action" == backup-status ]]; then
    backup_control check 0 0 || die 'Could not inspect backup capacity and protection.'
    return
  fi
  if [[ "$action" == backup-verify ]]; then
    running_images_match "$envfile" "$app" "$app_id" && postgres_schema_matches || die 'The accepted application or migration ledger is unavailable.'
    postgres_record_restore "$pin" || die 'Exact full restore evidence was not recorded. Protection remains in place.'
    backup_control reconcile 0 0 || die 'Restore proof was recorded. Backup protection still needs review.'
    return
  fi
  mode=postgres-upgrade
  if [[ "$action" == resume ]]; then mode=$(jq -er '.mode' "$pending")
  elif [[ "$action" == postgres-collation-repair ]]; then mode=$action
  fi
  if [[ "$mode" == postgres-collation-repair ]]; then
    postgres_repair
    return
  fi

  if [[ "$action" == resume ]]; then
    journal=$(jq -ce --arg head "$head" --arg commit "$commit" --arg volume "$volume" '
      select(.mode == "postgres-upgrade" and .targetCommit == $head and .acceptedCommit == $commit and .volume == $volume)' "$pending")
    progress=$(jq -er '.stage' <<<"$journal")
    if [[ "$progress" == quiesce ]]; then
      postgres_original_matches legacy-resume ||
        die 'The original PostgreSQL service changed. Follow the database recovery procedure.'
    else
      [[ "$version" == 180007 && "$identity" == "$(jq -r '.newImage' <<<"$journal")|running|healthy|volume:$volume" ]] ||
        die 'The target PostgreSQL service is unavailable. Follow the database recovery procedure.'
      captured=$(postgres_snapshot "$id")
      if [[ "$progress" == verified ]]; then
        # The application may already have resumed writes after validation.
        [[ "$(jq -c 'del(.rows)' <<<"$captured")" == "$(jq -cS '.snapshot | del(.rows)' <<<"$journal")" ]] ||
          die 'The target PostgreSQL identity or schema changed after validation.'
      else
        [[ "$progress" == replace && "$captured" == "$(jq -cS '.snapshot' <<<"$journal")" ]] ||
          die 'PostgreSQL evidence differs. Keep Web and Worker stopped for administrator review.'
      fi
    fi
  else
    postgres_collation_gate "$id"
    original=$(postgres_snapshot "$id")
    if [[ "$version" == 180007 ]]; then phase 'PostgreSQL 18.7 is already serving the CRM data volume; upgrade skipped.'; return; fi
    (( version < 180007 )) || die 'This command only upgrades older 18.x versions to 18.7.'
    [[ "$pin" =~ ^sha256:[0-9a-f]{64}$ ]] || die 'Supply the reviewed Docker Official postgres:18.7-trixie digest.'
    running_images_match "$envfile" "$app" "$app_id" || die 'The accepted application is not healthy.'
    postgres_schema_matches || die 'The running database does not match the accepted migration ledger.'
    postgres_backup_preflight 1 || die 'PostgreSQL upgrade backup capacity failed. No services were stopped.'
    postgres_existing_backup || die 'Create an encrypted backup with the existing backup unit before scheduling the upgrade.'
    postgres_template_probe "$id" || die 'template1 could not be cloned and cleaned up. No services were stopped.'
    old_id=${identity%%|*}
    [[ "$old_id" =~ ^sha256:[0-9a-f]{64}$ ]] || die 'The old PostgreSQL image identity is invalid.'
    reference="docker.io/library/postgres@$pin"
    phase 'Pulling and checking the approved PostgreSQL 18.7 image'
    release_step='PostgreSQL image pull' release_command 900s "${clean_env[@]}" "${docker_env[@]}" docker pull --platform linux/amd64 "$reference" </dev/null >>"$log" 2>&1
    new_id=$(docker image inspect --format '{{.Id}}' "$reference" 2>>"$log")
    [[ "$new_id" =~ ^sha256:[0-9a-f]{64}$ ]] || die 'The new PostgreSQL image identity is invalid.'
    [[ "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$new_id" 2>>"$log")" == linux/amd64 &&
       "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$old_id" 2>>"$log")" == linux/amd64 ]] ||
      die 'Both PostgreSQL images must be linux/amd64.'
    [[ "$(docker run --rm --pull never --network none --entrypoint sh "$new_id" \
      -ec 'grep -Fxq VERSION_CODENAME=trixie /etc/os-release && exec postgres --version' </dev/null 2>>"$log")" =~ (^|[[:space:]])18\.7([[:space:]]|$) ]] ||
      die 'The approved image is not PostgreSQL 18.7 on Debian Trixie.'
    live_locale=$(postgres_locale_runtime live "$id") || die 'The live libc, ICU and locale evidence is unavailable.'
    candidate_locale=$(postgres_locale_runtime candidate "$new_id") || die 'The candidate libc, ICU and locale evidence is unavailable.'
    printf '%s\n' 'Live locale runtime:' "$live_locale" 'Candidate locale runtime:' "$candidate_locale" >>"$log"
    postgres_locale_compatible "$live_locale" "$candidate_locale" ||
      die 'The target libc version, ICU libraries or locale data differ. Review in an isolated clone before scheduling the upgrade.'
    postgres_collation_gate "$id"
    docker image tag "$old_id" "lumina-crm-postgres-rollback:${old_id#sha256:}" >>"$log" 2>&1
    journal=$(jq -cn --arg request "$(cat /proc/sys/kernel/random/uuid)" --arg head "$head" --arg commit "$commit" \
      --arg id "$id" --arg old "$old_id" --arg new "$new_id" --arg volume "$volume" --arg log "$log" --argjson original "$original" '
      {entrypoint:"bash",mode:"postgres-upgrade",stage:"quiesce",requestId:$request,targetCommit:$head,
       acceptedCommit:$commit,oldContainer:$id,oldImage:$old,newImage:$new,volume:$volume,logPath:$log,original:$original}')
    postgres_original_matches && running_images_match "$envfile" "$app" "$app_id" ||
      die 'The original database or accepted application changed during preflight. No services were stopped.'
    postgres_backup_preflight 1 check || die 'PostgreSQL upgrade backup capacity changed. No services were stopped.'
    durable_write "$pending" "$journal"
    phase 'Stopping Web and Worker writes before the encrypted backup'
    if ! postgres_upgrade_quiesce; then
      journal=$(jq -ce --arg failure "$upgrade_failure" '.failure=$failure' <<<"$journal")
      durable_write "$pending" "$journal"
      if postgres_original_matches && postgres_start_application; then
        postgres_finish FAILED_SERVICE_RESTORED
        die "Upgrade failed during $upgrade_failure. Original PostgreSQL and application service were verified and restored."
      fi
      die "Upgrade failed during $upgrade_failure. Recovery could not be verified; keep the pending request and review status."
    fi
    journal=$(jq -ce --argjson snapshot "$snapshot" --arg backup "$backup" '
      .stage="replace" | .snapshot=$snapshot | .backup=$backup' <<<"$journal")
    durable_write "$pending" "$journal"
    phase 'Replacing only CRM PostgreSQL on the existing data volume'
    release_step='Waiting for PostgreSQL' release_command 280s "${clean_env[@]}" "${docker_env[@]}" docker compose \
      --project-name lumina-crm --env-file "$envfile" -f "$source_dir/compose.production.yml" -f "$pg_override" \
      up -d --no-deps --no-build --pull never --force-recreate --wait --wait-timeout 240 postgres </dev/null >>"$log" 2>&1 ||
      die 'PostgreSQL replacement did not verify. Keep the pending request and use database recovery.'
    id=$(postgres_container "$envfile")
    [[ "$(postgres_identity "$id")" == "$new_id|running|healthy|volume:$volume" &&
      "$(postgres_sql "$id" 'SHOW server_version_num')" == 180007 &&
      "$(postgres_snapshot "$id")" == "$snapshot" ]] ||
      die 'PostgreSQL version, image, volume or SQL evidence differs. Keep Web and Worker stopped.'
    progress=replace
  fi

  if [[ "$progress" != quiesce ]]; then
    postgres_collation_gate "$id"
    postgres_schema_matches || die 'Target PostgreSQL does not match the accepted migration ledger.'
    journal=$(jq -ce '.stage="verified"' <<<"$journal")
    durable_write "$pending" "$journal"
  fi
  postgres_start_application || die 'The accepted application did not become healthy. Inspect and use resume.'
  if [[ "$progress" == quiesce ]]; then
    postgres_finish CANCELLED
    phase 'Upgrade cancelled; original PostgreSQL and application recovered.'
  else
    postgres_finish SUCCESS
    phase 'PostgreSQL 18.7 accepted on the original CRM data volume.'
  fi
}
