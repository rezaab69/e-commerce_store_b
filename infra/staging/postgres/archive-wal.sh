#!/bin/sh
# PostgreSQL's archive_command: keeps a finished log segment, compressed, for a restore to any
# moment. It succeeds only when the file is complete on disk: otherwise PostgreSQL keeps the
# segment and asks again. The same segment may come twice, after a crash; another one of the same
# name is refused.
set -eu
target="/backups/wal/$2.gz"
if [ -e "$target" ]; then
  gzip -dc "$target" | cmp -s - "$1"
  exit
fi
mkdir -p /backups/wal
gzip -c "$1" > "$target.partial"
sync "$target.partial"
mv "$target.partial" "$target"
