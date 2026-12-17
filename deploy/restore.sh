#!/bin/sh
# Replaces the whole database with a backup: sh deploy/restore.sh backups/<file>.dump
set -eu
cd "$(dirname "$0")/.."

file="${1:?Usage: sh deploy/restore.sh backups/<file>.dump}"
[ -f "$file" ] || { echo "No such file: $file" >&2; exit 1; }
compose() { docker compose -f compose.prod.yaml --env-file .env.production "$@"; }

printf 'This deletes everything in the current database and loads %s.\nType "restore" to go on: ' "$file"
read -r answer
[ "$answer" = restore ] || { echo 'Nothing changed.'; exit 1; }

compose stop api worker backup
# Creates the database roles on a new server. The backup refers to them but doesn't contain them.
compose run --rm migrate
compose exec -T postgres dropdb -U hookflow --force hookflow
compose exec -T postgres createdb -U hookflow hookflow
compose exec -T postgres pg_restore -U hookflow -d hookflow --exit-on-error < "$file"
compose up -d --wait
echo 'Restored.'
