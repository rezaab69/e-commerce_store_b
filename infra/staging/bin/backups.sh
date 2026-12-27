# shellcheck shell=bash
# Backups and restores of a server (infrastructure §10; runbook: docs/operations/staging.md).
# Sourced by storebuilder, whose settings and functions it uses.
#
#   /opt/storebuilder/backups/postgres/base   a full copy of the database per day
#   /opt/storebuilder/backups/postgres/wal    every change since, for any moment in between
#   /opt/storebuilder/backups/files           the uploads and the settings with their secrets
#
# They are on the server itself, which protects from mistakes and not from losing the server: set
# BACKUP_COPY_TO in site.env for a copy elsewhere, made every five minutes.

# Days of full copies kept, with every change since the oldest.
KEEP_BACKUPS=7

backup() {
  one_at_a_time
  load_site
  local name base oldest first
  name=$(date -u +%Y%m%dT%H%M%SZ)
  base=/backups/postgres-base
  step "Database"
  # -X none: the changes made during the copy are in the archive like all others.
  platform exec -T --user postgres postgres \
    pg_basebackup --pgdata="/backups/base/$name.partial" --format=tar --gzip --wal-method=none --checkpoint=fast
  mv "$SB_BACKUPS/postgres/base/$name.partial" "$SB_BACKUPS/postgres/base/$name"

  step "Uploads and settings"
  # An upload is never changed once it is there, so a copy of a running storage is a whole one.
  platform exec -T storage tar -C / -cf - data | gzip >"$SB_BACKUPS/files/uploads-$name.tar.gz.partial"
  mv "$SB_BACKUPS/files/uploads-$name.tar.gz.partial" "$SB_BACKUPS/files/uploads-$name.tar.gz"
  # Without CREDENTIAL_KEYS, the merchants' payment credentials in the database are unreadable.
  tar -C "$ROOT" -czf "$SB_BACKUPS/files/settings-$name.tar.gz" config

  find "$SB_BACKUPS/files" -type f -mtime "+$KEEP_BACKUPS" -delete
  for base in $(find "$SB_BACKUPS/postgres/base" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort | head -n "-$KEEP_BACKUPS"); do
    rm -rf "${SB_BACKUPS:?}/postgres/base/$base"
  done
  # Changes older than the oldest full copy serve no restore.
  oldest=$(find "$SB_BACKUPS/postgres/base" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort | head -n 1)
  first=$(tar -xzOf "$SB_BACKUPS/postgres/base/$oldest/base.tar.gz" backup_label |
    sed -n 's/^START WAL LOCATION: .*(file \([0-9A-F]*\))$/\1/p')
  [ -n "$first" ] || fail "the oldest backup, $oldest, names no first log segment"
  platform exec -T --user postgres postgres pg_archivecleanup -x .gz /backups/wal "$first"

  printf '%s %s\n' "$name" "$(du -sh "$SB_BACKUPS" | cut -f1) in all" >>"$STATE/backups"
  date +%s >"$STATE/backup-succeeded"
  measure
  say "Backed up: $name"
}

# Every five minutes, by the timer: numbers for the alerts, and the copy elsewhere.
watch() {
  load_site
  measure
  local target
  target=$(site BACKUP_COPY_TO)
  if [ -n "$target" ]; then
    # Files that are still being written are skipped, and never fail the copy.
    rsync --archive --delete-after --exclude '*.partial' "$SB_BACKUPS/" "$target/"
    date +%s >"$STATE/copy-succeeded"
    measure
  fi
}

measure() {
  local archived pending sound at
  archived=$(platform exec -T postgres psql --username=postgres --no-psqlrc --tuples-only --no-align --command \
    "SELECT count(*) || ' ' || coalesce(extract(epoch FROM now() - min(modification))::int, 0)
       FROM pg_ls_archive_statusdir() WHERE name LIKE '%.ready'" 2>/dev/null || echo '-1 -1')
  read -r pending archived <<<"$archived"
  {
    printf 'sb_backup_last_success_timestamp_seconds %s\n' "$(cat "$STATE/backup-succeeded" 2>/dev/null || echo 0)"
    printf 'sb_backup_wal_pending_segments %s\n' "$pending"
    printf 'sb_backup_wal_oldest_pending_seconds %s\n' "$archived"
    if [ -f "$STATE/copy-succeeded" ]; then
      printf 'sb_backup_copy_last_success_timestamp_seconds %s\n' "$(cat "$STATE/copy-succeeded")"
    fi
    printf 'sb_security_contact_expires_timestamp_seconds %s\n' \
      "$(date -d "$(sed -n 's/^Expires: //p' "$SB_RUN/edge/well-known/security.txt" 2>/dev/null || true)" +%s)"
    if [ -f "$STATE/checkout-page" ]; then
      read -r sound at <"$STATE/checkout-page"
      printf 'sb_checkout_page_sound %s\nsb_checkout_page_checked_timestamp_seconds %s\n' "$sound" "$at"
    fi
  } | put "$SB_RUN/metrics/storebuilder.prom" 444
}

restore_help() {
  cat <<'EOF'
Usage: storebuilder restore [--to <moment>] [--from <backup>] [--activate]

  Restores the database into a new volume, beside the live one, and says what it holds. Nothing
  live is touched, so this alone is the restore drill: the new volume is removed at the end.

  --to <moment>      as it was then, such as '2026-12-24 09:30:00+00'; default: the last change
  --from <backup>    a full copy to begin with; default: the newest before the moment
  --activate         then stops the application and makes the restored database the live one.
                     The database it replaces is kept, in its own volume.
EOF
}

drop_restored() {
  local code=$?
  docker rm --force "$SB_PREFIX-restore" >/dev/null 2>&1 || true
  docker volume rm "$RESTORED" >/dev/null 2>&1 || true
  if [ "$code" != 0 ]; then
    say "The live database was not touched. If the application was stopped for this: storebuilder restart" >&2
  fi
}

restore() {
  local moment='' from='' activate='' name volume container newest recovery
  while [ $# -gt 0 ]; do
    case $1 in
      --to) moment=${2:?} && shift 2 ;;
      --from) from=${2:?} && shift 2 ;;
      --activate) activate=1 && shift ;;
      *) restore_help && return 2 ;;
    esac
  done
  one_at_a_time
  load_site
  newest=$(date -u +%Y%m%dT%H%M%SZ)
  if [ -n "$moment" ]; then newest=$(date -u -d "$moment" +%Y%m%dT%H%M%SZ) || fail "not a moment: $moment"; fi
  if [ -z "$from" ]; then
    # A copy serves a moment only when it was finished by then; its name is when it began.
    from=$(find "$SB_BACKUPS/postgres/base" -mindepth 1 -maxdepth 1 ! -name '*.partial' -printf '%f\n' |
      sort | awk -v newest="$newest" '$0 <= newest' | tail -n 1)
  fi
  [ -n "$from" ] && [ -f "$SB_BACKUPS/postgres/base/$from/base.tar.gz" ] || fail "no full copy from before ${moment:-now}"

  if [ -n "$activate" ]; then
    local slot commit
    read -r slot commit <<<"$(live)" || true
    step "Stop the application"
    # Nothing may be written that the restored database would not have.
    if [ -n "$commit" ]; then app "$slot" "$commit" stop --timeout 40; fi
  fi
  # The last changes too: closes the segment being written, and waits until it is archived.
  if [ -z "$moment" ] && [ -n "$(platform ps --quiet postgres)" ]; then
    platform exec -T postgres psql --username=postgres --no-psqlrc --quiet --tuples-only --command \
      'SELECT pg_switch_wal()' >/dev/null || say "The database does not answer: changes of the last minutes may be missing"
    sleep 5
  fi

  name=$(date -u +%Y%m%d%H%M%S)
  volume=$SB_PREFIX-postgres-$name
  container=$SB_PREFIX-restore
  step "Restore $from into the volume $volume"
  docker volume create "$volume" >/dev/null
  recovery="restore_command = 'gzip -dc /backups/wal/%f.gz > %p'
recovery_target_action = 'promote'
archive_mode = off"
  if [ -n "$moment" ]; then recovery="$recovery
recovery_target_time = '$moment'"; fi
  local image
  image=$(platform config --images postgres | grep '^postgres:' | head -n 1)
  docker run --rm --network none --volume "$volume:/var/lib/postgresql" \
    --volume "$SB_BACKUPS/postgres:/backups:ro" --env RECOVERY="$recovery" --env FROM="$from" "$image" \
    bash -euc 'data=/var/lib/postgresql/18/docker
      mkdir -p "$data"
      tar -C "$data" -xzf "/backups/base/$FROM/base.tar.gz"
      mkdir -p "$data/pg_wal"
      touch "$data/recovery.signal"
      printf "%s\n" "$RECOVERY" >> "$data/postgresql.auto.conf"
      chown -R postgres:postgres /var/lib/postgresql
      chmod 700 "$data"'
  docker rm --force "$container" >/dev/null 2>&1 || true
  # Whatever ends this leaves no half-made copy behind.
  RESTORED=$volume
  trap drop_restored EXIT
  docker run --detach --name "$container" --network none --volume "$volume:/var/lib/postgresql" \
    --volume "$SB_BACKUPS/postgres:/backups:ro" "$image" >/dev/null
  # Replaying a day of changes takes minutes; a recovery that cannot work ends the server.
  local ask=(docker exec "$container" psql --username=postgres --no-psqlrc --tuples-only --no-align) waited=0
  until [ "$("${ask[@]}" --command 'SELECT pg_is_in_recovery()' 2>/dev/null)" = f ]; do
    if [ "$(docker inspect --format '{{.State.Running}}' "$container")" != true ] || [ "$waited" -ge 1800 ]; then
      docker logs --tail 20 "$container" >&2
      fail "the database could not be restored"
    fi
    sleep 2
    waited=$((waited + 2))
  done
  step "What it holds"
  "${ask[@]}" --dbname=storebuilder --field-separator=' ' --command "
    SELECT 'stores', count(*) FROM platform.stores UNION ALL
    SELECT 'orders', count(*) FROM tenant.orders" --command \
    "SELECT 'last order placed ' || coalesce(max(placed_at)::text, 'never') FROM tenant.orders"

  if [ -z "$activate" ]; then
    say "The drill passed; the live database was not touched. Add --activate to make it the live one."
    return
  fi
  # As the archive's settings were for the recovery alone.
  "${ask[@]}" --command 'ALTER SYSTEM RESET ALL' >/dev/null
  docker stop --time 60 "$container" >/dev/null
  docker rm "$container" >/dev/null
  trap - EXIT

  step "Switch to the restored database"
  printf '%s\n' "$volume" | put "$STATE/postgres-volume"
  say "The database before is kept in the volume $SB_POSTGRES_VOLUME"
  export SB_POSTGRES_VOLUME=$volume
  valkey_settings
  platform up --detach --wait --wait-timeout 300 postgres
  if [ -n "$commit" ]; then
    # Answers cached from the database before.
    printf 'AUTH %s\nFLUSHALL\n' "$(secret VALKEY_PASSWORD)" | platform exec -T valkey valkey-cli >/dev/null
    app "$slot" "$commit" up --detach --wait --wait-timeout "$HEALTH_TIMEOUT"
    check_live "$commit"
    say "Now rebuild the search index: storebuilder platform search reindex --all"
  fi
  record restore "$volume"
}
