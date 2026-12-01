# PostgreSQL patch maintenance shares the release locks and pending-request guard.

postgres_sql() {
  docker exec "$1" sh -ec '
    export PGPASSWORD="$(cat /run/secrets/postgres_superuser_password)"
    exec psql -XAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d lumina_crm -c "$1"
  ' sh "$2" </dev/null 2>>"$log"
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
    );" | jq -ceS 'select(.cluster and .database and .migrations and .extensions and .roles and .rows)'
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

postgres_maintenance() {
  local envfile="$state/compose.env" accepted="$state/last-success.json"
  local log id identity volume old_id new_id version previous app app_id ops commit backup snapshot captured reference progress journal
  exec 5>&2
  mkdir -p -- "$log_root"
  log=$(mktemp "$log_root/postgres-18.7.XXXXXXXX.log")
  trap 'rc=$?; if [[ -n "${pg_override:-}" ]]; then rm -f -- "$pg_override"; fi; printf "CRM PostgreSQL: exit %d after %ds\n" "$rc" "$SECONDS" >&5' EXIT
  phase "PostgreSQL maintenance log $log"
  previous=$(jq -ce 'select(type == "object")' "$accepted")
  commit=$(jq -er '.commit' <<<"$previous")
  app=$(jq -er '.currentImage' <<<"$previous")
  ops=$(jq -er '.operationsImage' <<<"$previous")
  app_id=$(image_id "$app" "$commit") || die 'The accepted application image is unavailable.'
  image_id "$ops" "$commit" operations >/dev/null || die 'The accepted operations image is unavailable.'
  [[ "$(compose_images "$envfile" "$app" "$ops")" == "$(cat "$envfile")" ]] ||
    die 'The accepted Compose environment changed.'
  [[ -z "$(docker ps -a --filter 'name=^/lumina-crm-release-' --format '{{.Names}}')" ]] ||
    die 'Inspect the earlier CRM one-off operation before continuing.'
  [[ -z "$(compose "$envfile" --profile ops ps --all --status running --quiet backup restore-test)" ]] ||
    die 'A CRM backup or restore test is already running.'
  id=$(postgres_container "$envfile") || die 'The existing CRM PostgreSQL service was not found.'
  identity=$(postgres_identity "$id")
  volume=$(compose "$envfile" config --format json 2>>"$log" | jq -er '
    select(.services.postgres.environment.PGDATA == "/var/lib/postgresql/18/docker")
    | (.services.postgres.volumes[] | select(.type == "volume" and .target == "/var/lib/postgresql") | .source) as $mount
    | .volumes[$mount] | select(.external == true) | .name | select(test("^[a-zA-Z0-9_.-]+$"))')
  [[ "$identity" == *"|running|healthy|volume:$volume" ]] || die 'The existing PostgreSQL service or its volume needs administrator recovery.'
  version=$(postgres_sql "$id" 'SHOW server_version_num')
  [[ "$version" =~ ^18[0-9]{4}$ ]] || die 'The live CRM database must be on PostgreSQL major version 18.'
  phase "Live PostgreSQL server_version_num $version"

  if [[ "$action" == resume ]]; then
    journal=$(jq -ce --arg head "$head" --arg commit "$commit" --arg volume "$volume" '
      select(.mode == "postgres-upgrade" and .targetCommit == $head and .acceptedCommit == $commit and .volume == $volume)' "$pending")
    progress=$(jq -er '.stage' <<<"$journal")
    if [[ "$progress" == quiesce ]]; then
      [[ "$id" == "$(jq -r '.oldContainer' <<<"$journal")" &&
         "$identity" == "$(jq -r '.oldImage' <<<"$journal")|running|healthy|volume:$volume" ]] ||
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
    [[ ! -e "$pending" && ! -L "$pending" ]] || die 'A request is pending. Inspect status before continuing.'
    postgres_snapshot "$id" >/dev/null
    if [[ "$version" == 180007 ]]; then phase 'PostgreSQL 18.7 is already serving the CRM data volume; upgrade skipped.'; return; fi
    (( version < 180007 )) || die 'This command only upgrades older 18.x versions to 18.7.'
    [[ "$pin" =~ ^sha256:[0-9a-f]{64}$ ]] || die 'Supply the reviewed Docker Official postgres:18.7-trixie digest.'
    [[ "$commit" == "$head" ]] || die 'First accept the current Bash application release.'
    running_images_match "$envfile" "$app" "$app_id" || die 'The accepted application is not healthy.'
    old_id=${identity%%|*}
    [[ "$old_id" =~ ^sha256:[0-9a-f]{64}$ ]] || die 'The old PostgreSQL image identity is invalid.'
    reference="docker.io/library/postgres@$pin"
    phase 'Pulling and checking the approved PostgreSQL 18.7 image'
    release_step='PostgreSQL image pull' release_command 900s "${clean_env[@]}" "${docker_env[@]}" docker pull "$reference" </dev/null >>"$log" 2>&1
    new_id=$(docker image inspect --format '{{.Id}}' "$reference" 2>>"$log")
    [[ "$new_id" =~ ^sha256:[0-9a-f]{64}$ ]] || die 'The new PostgreSQL image identity is invalid.'
    [[ "$(docker run --rm --pull never --network none --entrypoint sh "$new_id" \
      -ec 'grep -Fxq VERSION_CODENAME=trixie /etc/os-release && exec postgres --version' </dev/null 2>>"$log")" =~ (^|[[:space:]])18\.7([[:space:]]|$) ]] ||
      die 'The approved image is not PostgreSQL 18.7 on Debian Trixie.'
    docker image tag "$old_id" "lumina-crm-postgres-rollback:${old_id#sha256:}" >>"$log" 2>&1
    journal=$(jq -cn --arg request "$(cat /proc/sys/kernel/random/uuid)" --arg head "$head" --arg commit "$commit" \
      --arg id "$id" --arg old "$old_id" --arg new "$new_id" --arg volume "$volume" --arg log "$log" '
      {entrypoint:"bash",mode:"postgres-upgrade",stage:"quiesce",requestId:$request,targetCommit:$head,
       acceptedCommit:$commit,oldContainer:$id,oldImage:$old,newImage:$new,volume:$volume,logPath:$log}')
    durable_write "$pending" "$journal"
    phase 'Stopping Web and Worker writes before the encrypted backup'
    compose "$envfile" stop web worker </dev/null >>"$log" 2>&1
    snapshot=$(postgres_snapshot "$id")
    phase 'Creating and restoring the exact encrypted pre-upgrade backup'
    one_off "$envfile" backup 3600s || die 'Backup failed; PostgreSQL was not replaced.'
    backup=$(sed -n 's/^BACKUP_FILE=\(lumina-crm-[0-9]\{8\}T[0-9]\{6\}Z\.dump\.enc\)$/\1/p' "$log")
    [[ "$backup" =~ ^lumina-crm-[0-9]{8}T[0-9]{6}Z\.dump\.enc$ ]] ||
      die 'The exact encrypted database backup was not identified.'
    one_off "$envfile" restore-test 7200s "$backup" || die 'Restore verification failed; PostgreSQL was not replaced.'
    [[ "$(postgres_snapshot "$id")" == "$snapshot" ]] || die 'PostgreSQL changed during backup and restore verification.'
    docker run --rm --pull never --network none --read-only \
      --mount "type=volume,src=$volume,dst=/data,readonly" --entrypoint sh "$new_id" \
      -ec 'test "$(cat /data/18/docker/PG_VERSION)" = 18 && test -s /data/18/docker/global/pg_control' </dev/null >>"$log" 2>&1 ||
      die 'The verified volume does not contain an existing PostgreSQL 18 data directory.'
    journal=$(jq -ce --argjson snapshot "$snapshot" --arg backup "$backup" '
      .stage="replace" | .snapshot=$snapshot | .backup=$backup' <<<"$journal")
    durable_write "$pending" "$journal"
    pg_override=$(mktemp "$state/.postgres.XXXXXX")
    jq -cn --arg image "$reference" '{services:{postgres:{image:$image}}}' >"$pg_override"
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
    journal=$(jq -ce '.stage="verified"' <<<"$journal")
    durable_write "$pending" "$journal"
  fi
  phase 'Starting accepted Web and Worker and checking readiness'
  wait_for_application "$envfile" && running_images_match "$envfile" "$app" "$app_id" ||
    die 'The accepted application did not become healthy. Inspect and use resume.'
  readiness "$(jq -er '.version' <<<"$previous")" | jq -e '
    .checks.environment and .checks.auth and .checks.database and .checks.workers' >/dev/null
  id=$(jq -er '.requestId | select(test("^[0-9a-f-]{36}$"))' <<<"$journal")
  [[ ! -e "$state/request-$id.json" ]] || die 'The maintenance archive already exists.'
  journal=$(jq -ce --arg completed "$(date -u +%FT%TZ)" '
    .completedAt=$completed | .result=(if .stage=="quiesce" then "CANCELLED" else "SUCCESS" end)' <<<"$journal")
  durable_write "$pending" "$journal"
  mv -T -- "$pending" "$state/request-$id.json"
  sync "$state"
  if [[ "$progress" == quiesce ]]; then phase 'Upgrade cancelled; original PostgreSQL and application recovered.'
  else phase 'PostgreSQL 18.7 accepted on the original CRM data volume.'; fi
}
