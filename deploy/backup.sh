#!/bin/sh
# Runs inside the backup container. Makes one dump a day and tries again after an hour if it fails.
set -u
umask 077

while true; do
  file="/backups/hookflow-$(date -u +%Y-%m-%d-%H%M%S).dump"
  # The second command reads the dump back, so a broken file is never kept as a backup.
  if pg_dump --format=custom --file="$file.part" && pg_restore --list "$file.part" >/dev/null; then
    mv "$file.part" "$file"
    echo "Backup saved: $file"
    find /backups -name 'hookflow-*.dump' -mtime +14 -delete
    sleep 86400
  else
    rm -f "$file.part"
    echo 'Backup failed. Trying again in an hour.' >&2
    sleep 3600
  fi
done
