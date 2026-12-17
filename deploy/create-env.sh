#!/bin/sh
# Creates .env.production with random secrets: sh deploy/create-env.sh <app domain> <webhook domain>
set -eu
cd "$(dirname "$0")/.."
umask 077

usage='Usage: sh deploy/create-env.sh app.example.com in.example.com'
app="${1:?$usage}"
ingest="${2:?$usage}"
[ ! -e .env.production ] || { echo '.env.production already exists. Nothing changed.' >&2; exit 1; }

cat > .env.production <<EOF
APP_DOMAIN=$app
INGEST_DOMAIN=$ingest

# From your email provider. Write special characters in the password as %XX.
SMTP_URL=
EMAIL_FROM=HookFlow <no-reply@$app>

EVENT_RETENTION_DAYS=30

# Keep a copy of this key outside the server. Without it, backups can't be read.
ENCRYPTION_KEY=$(openssl rand -base64 32)
AUTH_SECRET=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 32)
API_DATABASE_PASSWORD=$(openssl rand -hex 32)
REDIS_PASSWORD=$(openssl rand -hex 32)
EOF
echo 'Created .env.production. Fill in SMTP_URL and check EMAIL_FROM.'
