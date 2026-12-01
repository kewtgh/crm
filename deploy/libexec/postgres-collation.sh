# Only the production entrypoint calls these functions, with its three locks held.

postgres_collation_report() {
  local container=$1 catalog row db inventory report='[]' sql
  sql=$(cat "$source_dir/deploy/libexec/postgres-collation-inventory.sql") || return 1
  catalog=$(postgres_sql "$container" "
    SELECT jsonb_build_object('protocol',1,'serverVersion',current_setting('server_version'),
      'serverVersionNum',current_setting('server_version_num')::int,
      'cluster',(pg_control_system()).system_identifier::text,
      'databases',(SELECT jsonb_agg(jsonb_build_object('name',datname,'connections',datallowconn,
        'provider',CASE datlocprovider WHEN 'c' THEN 'libc' WHEN 'i' THEN 'icu' WHEN 'b' THEN 'builtin' ELSE 'unknown' END,
        'locale',coalesce(datlocale,datcollate),'ctype',datctype,'recorded',datcollversion,
        'actual',pg_database_collation_actual_version(oid)) ORDER BY datname) FROM pg_database));
  " lumina_crm ro) || return 1
  jq -e '.serverVersionNum >= 180000 and .serverVersionNum < 190000 and
    (.cluster | test("^[0-9]+$")) and ([.databases[].name] | (index("template0") != null and
    index("template1") != null and index("postgres") != null and index("lumina_crm") != null))' \
    <<<"$catalog" >/dev/null || return 1
  while IFS= read -r row; do
    db=$(jq -r '.name' <<<"$row") || return 1
    inventory=null
    if [[ "$db" =~ ^[a-zA-Z0-9_.-]+$ ]] && jq -e '.connections and .name != "template0"' <<<"$row" >/dev/null; then
      inventory=$(postgres_sql "$container" "$sql" "$db" ro) || inventory=null
    fi
    report=$(printf '%s\n' "$report" "$row" "$inventory" | jq -cse '
      .[2] as $objects |
      .[0] + [(.[1] + {objects:$objects}) | . + {status:(
        if .name == "template0" and (.connections | not) and .recorded == null then "TEMPLATE0_EXPECTED"
        elif .name == "template0" or .provider == "unknown" or .objects == null then "UNKNOWN"
        elif (.objects.invalidIndexes | length) > 0 then "REVIEW_REQUIRED"
        elif .provider == "libc" and .locale == "en_US.utf8" and .actual == null then "UNKNOWN"
        elif .recorded == .actual and (.objects.explicit | length) == 0 then "HEALTHY"
        elif (.recorded == null) != (.actual == null) or
             any(.objects.explicit[]; .recorded == null or .actual == null) then "UNKNOWN"
        elif (.name | IN("template1","postgres","lumina_crm") | not) or (.objects.review | length) != 0 or
             any(.objects.explicit[].dependencies[]; .index | not) then "REVIEW_REQUIRED"
        else "REPAIRABLE" end)}]') || return 1
  done < <(jq -c '.databases[]' <<<"$catalog")
  printf '%s\n' "$catalog" "$report" | jq -cse '.[1] as $db | .[0] |
    select((.databases | length) == ($db | length)) |
    .databases=$db | .status=(
      if any($db[]; .status=="UNKNOWN") then "UNKNOWN"
      elif any($db[]; .status=="REVIEW_REQUIRED") then "REVIEW_REQUIRED"
      elif any($db[]; .status=="REPAIRABLE") then "REPAIRABLE" else "HEALTHY" end)'
}

postgres_show_collation() {
  jq -r '"PostgreSQL \(.serverVersion), cluster \(.cluster), collation status \(.status)",
    (.databases[] | "  \(.name) \(.provider) \(.locale): recorded=\(.recorded // "NULL"), actual=\(.actual // "NULL") [\(.status)]"),
    (.databases[] as $db | $db.objects.review[]? | "  \($db.name) \(.reason): \(.object)"),
    (.databases[] as $db | $db.objects.explicit[]? | "  \($db.name) explicit \(.name): \(.recorded // "NULL") -> \(.actual // "NULL"), \(.dependencies | length) dependent object(s)")' <<<"$1"
  printf 'COLLATION_REPORT=%s\n' "$1"
}

postgres_collation_gate() {
  local report
  report=$(postgres_collation_report "$1") ||
    die 'Collation evidence unavailable. Run postgres-collation-check before retrying.'
  if ! jq -e '.status == "HEALTHY"' <<<"$report" >/dev/null; then
    postgres_show_collation "$report"
    die 'Collation preflight blocked. Use postgres-collation-check and the separately approved postgres-collation-repair.'
  fi
}

postgres_template_probe() {
  local name="lumina_collation_probe_$(tr -d '-' </proc/sys/kernel/random/uuid)"
  [[ "$name" =~ ^lumina_collation_probe_[0-9a-f]{32}$ ]] || return 1
  postgres_sql "$1" "CREATE DATABASE $name TEMPLATE template1" postgres || return 1
  if ! postgres_sql "$1" "DROP DATABASE $name" postgres; then
    phase "Review the temporary database $name before retrying."
    return 1
  fi
}

postgres_rebuild_collation() {
  local container=$1 database=$2 report disposition
  [[ "$database" == template1 || "$database" == postgres || "$database" == lumina_crm ]] || return 1
  report=$(postgres_collation_report "$container") || return 1
  jq -e '.status | IN("HEALTHY","REPAIRABLE")' <<<"$report" >/dev/null || return 1
  disposition=$(jq -er --arg db "$database" '.databases[] | select(.name==$db) | .status' <<<"$report") || return 1
  [[ "$disposition" == REPAIRABLE ]] || [[ "$disposition" == HEALTHY ]] || return 1
  if [[ "$disposition" == HEALTHY ]]; then return 0; fi
  phase "Rebuilding system and user indexes in $database"
  postgres_sql "$container" "REINDEX SYSTEM $database" "$database" long || return 1
  postgres_sql "$container" "REINDEX DATABASE $database" "$database" long || return 1
  # Re-evaluate validated collation-sensitive CHECKs from the heap. A CHECK
  # can depend on locale even when there is no explicit pg_depend reference.
  postgres_sql "$container" "
    DO \$\$
    DECLARE item record; violated boolean;
    BEGIN
      FOR item IN SELECT c.conname, n.nspname, r.relname, pg_get_expr(c.conbin,c.conrelid) AS expression
        FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
        WHERE c.contype='c' AND c.convalidated AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
          AND c.conbin::text ~ ':(inputcollid|collOid) [1-9]'
      LOOP
        EXECUTE format('SELECT EXISTS (SELECT FROM ONLY %I.%I WHERE (%s) IS FALSE)',
          item.nspname,item.relname,item.expression) INTO violated;
        IF violated THEN RAISE EXCEPTION 'CHECK failed under active locale: %.%.%', item.nspname,item.relname,item.conname; END IF;
      END LOOP;
      IF EXISTS (SELECT FROM pg_index WHERE NOT (indisvalid AND indisready AND indislive)) THEN
        RAISE EXCEPTION 'Invalid index found after rebuilding';
      END IF;
    END \$\$;" "$database" scan || return 1
  # Metadata changes commit together. All index rebuilding and CHECK
  # validation must succeed first. Do not change template0.
  postgres_sql "$container" "
    BEGIN;
    DO \$\$
    DECLARE item record;
    BEGIN
      FOR item IN SELECT n.nspname,c.collname FROM pg_collation c JOIN pg_namespace n ON n.oid=c.collnamespace
        WHERE c.collprovider <> 'd' AND c.collencoding IN (-1, pg_char_to_encoding(current_setting('server_encoding')))
          AND c.collversion IS NOT NULL AND c.collversion <> pg_collation_actual_version(c.oid)
      LOOP EXECUTE format('ALTER COLLATION %I.%I REFRESH VERSION', item.nspname,item.collname); END LOOP;
      IF EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND
        datcollversion IS NOT NULL AND datcollversion <> pg_database_collation_actual_version(oid)) THEN
        EXECUTE format('ALTER DATABASE %I REFRESH COLLATION VERSION', current_database());
      END IF;
    END \$\$;
    COMMIT;" "$database" || return 1
  report=$(postgres_collation_report "$container") || return 1
  jq -e --arg db "$database" 'any(.databases[]; .name==$db and .status=="HEALTHY")' <<<"$report" >/dev/null
}

postgres_repair() {
  local report stage captured
  if [[ "$action" == resume ]]; then
    journal=$(jq -ce --arg head "$head" --arg volume "$volume" '
      select(.entrypoint=="bash" and .mode=="postgres-collation-repair" and
        .targetCommit==$head and .acceptedCommit==$head and .volume==$volume)' "$pending") ||
      die 'The pending collation repair does not match this accepted checkout and volume.'
    postgres_original_matches || die 'The PostgreSQL identity, ledger or operation state changed. Keep the pending request.'
    stage=$(jq -er '.stage' <<<"$journal")
    if [[ "$stage" == quiesce ]]; then
      postgres_start_application || die 'Application recovery could not be verified.'
      postgres_finish CANCELLED
      phase 'Collation repair cancelled before changes. The original application was verified and restored.'
      return
    fi
    if [[ "$stage" != verified ]]; then
      postgres_writes_stopped || die 'Writes or conflicting sessions are still active. Keep the pending request.'
      [[ "$(postgres_snapshot "$id")" == "$(jq -cS '.snapshot' <<<"$journal")" ]] ||
        die 'Database evidence has changed since the pre-repair backup. Keep the pending request.'
      if [[ "$stage" != restore-after ]]; then
        postgres_backup_preflight 1 check || die 'Backup capacity cannot finish the pending repair. Keep the request and its protection.'
      fi
    fi
  else
    report=$(postgres_collation_report "$id") || die 'Collation evidence unavailable. Use postgres-collation-check.'
    postgres_show_collation "$report"
    if jq -e '.status=="HEALTHY"' <<<"$report" >/dev/null; then
      phase 'Collation evidence is healthy. No rebuild is required.'
      return
    fi
    jq -e '.status=="REPAIRABLE"' <<<"$report" >/dev/null ||
      die 'The inventory requires administrator review. Repair has not changed PostgreSQL.'
    running_images_match "$envfile" "$app" "$app_id" || die 'The accepted application is not healthy.'
    postgres_schema_matches || die 'The running database does not match the accepted migration ledger.'
    postgres_backup_preflight 2 || die 'Collation repair requires two protected backup slots. No services were stopped.'
    captured=$(postgres_snapshot "$id")
    journal=$(jq -cn --arg request "$(cat /proc/sys/kernel/random/uuid)" --arg head "$head" \
      --arg id "$id" --arg image "${identity%%|*}" --arg volume "$volume" --arg log "$log" --argjson original "$captured" '
      {entrypoint:"bash",mode:"postgres-collation-repair",stage:"quiesce",requestId:$request,
       targetCommit:$head,acceptedCommit:$head,oldContainer:$id,oldImage:$image,volume:$volume,
       logPath:$log,original:$original}')
    durable_write "$pending" "$journal"
    phase 'Stopping Web and Worker before the collation repair'
    compose "$envfile" stop web worker </dev/null >>"$log" 2>&1 && postgres_writes_stopped ||
      die 'Could not confirm quiescence. Use resume to recover the unchanged service.'
    snapshot=$(postgres_snapshot "$id")
    phase 'Creating the encrypted pre-repair backup'
    postgres_backup || die 'Pre-repair encrypted backup failed. Use resume to recover the unchanged service.'
    postgres_original_matches && postgres_writes_stopped && [[ "$(postgres_snapshot "$id")" == "$snapshot" ]] ||
      die 'The database changed during the pre-repair backup.'
    journal=$(jq -ce --arg before "$backup" --arg set "$backup_set_id" --argjson snapshot "$snapshot" '
      .beforeBackup=$before | .beforeBackupId=$set | .snapshot=$snapshot' <<<"$journal")
    set_stage template-indexes
    stage=template-indexes
  fi

  # Resume only the journaled phase. Rebuild can be repeated on the same
  # quiesced database if the atomic version refresh did not commit.
  case "$stage" in
    template-indexes)
      postgres_rebuild_collation "$id" template1 || die 'template1 rebuild or validation failed. Inspect the private maintenance log.'
      set_stage template-probe ;&
    template-probe)
      postgres_template_probe "$id" || die 'template1 could not be cloned and cleaned up.'
      set_stage postgres-indexes ;&
    postgres-indexes)
      postgres_rebuild_collation "$id" postgres || die 'postgres rebuild or validation failed. Inspect the private maintenance log.'
      set_stage restore-before ;&
    restore-before)
      backup=$(jq -er '.beforeBackup | select(test("^lumina-crm-[0-9]{8}T[0-9]{6}Z\\.dump\\.enc$"))' <<<"$journal")
      phase "Restoring the exact pre-repair backup $backup"
      postgres_restore_backup "$backup" && postgres_writes_stopped ||
        die 'Pre-repair restore verification failed. CRM indexes and version metadata have not been changed by this phase.'
      set_stage crm-indexes ;&
    crm-indexes)
      postgres_rebuild_collation "$id" lumina_crm || die 'CRM rebuild or validation failed. Inspect the private maintenance log.'
      set_stage backup-after ;&
    backup-after)
      postgres_collation_gate "$id"
      postgres_original_matches && postgres_writes_stopped &&
        [[ "$(postgres_snapshot "$id")" == "$(jq -cS '.snapshot' <<<"$journal")" ]] ||
        die 'Database data, identity or ledger differs from the pre-repair snapshot.'
      phase 'Creating a new encrypted post-repair backup'
      postgres_backup && [[ "$backup" != "$(jq -r '.beforeBackup' <<<"$journal")" ]] ||
        die 'A distinct encrypted post-repair backup was not verified.'
      journal=$(jq -ce --arg after "$backup" --arg set "$backup_set_id" '.afterBackup=$after | .afterBackupId=$set' <<<"$journal")
      set_stage restore-after ;&
    restore-after)
      backup=$(jq -er '.afterBackup | select(test("^lumina-crm-[0-9]{8}T[0-9]{6}Z\\.dump\\.enc$"))' <<<"$journal")
      phase "Restoring the exact post-repair backup $backup"
      postgres_restore_backup "$backup" && postgres_writes_stopped &&
        [[ "$(postgres_snapshot "$id")" == "$(jq -cS '.snapshot' <<<"$journal")" ]] ||
        die 'Post-repair restore or data verification failed. Keep the request pending.'
      set_stage verified ;&
    verified)
      postgres_collation_gate "$id"
      postgres_original_matches && postgres_start_application ||
        die 'Service read-back failed. Inspect the pending request and use resume.'
      postgres_finish SUCCESS
      backup_control reconcile 0 0 || phase 'Backup protection reconciliation needs review. The completed repair is archived.'
      phase 'Collation repair, both restore tests and accepted application health verified.' ;;
    *) die 'Unrecognized collation repair stage. Keep the request pending for review.' ;;
  esac
}
