# Deploying HookFlow

Everything runs on one Linux server with Docker Compose. That is enough to start with, but if the server is down, so is HookFlow. Providers such as Stripe send webhooks again when that happens.

## What you need

- A server with Docker, 4 GB of memory and a public IPv4 address. Open ports 80 and 443, and 22 for yourself.
- Two addresses on a domain you own, one for the dashboard and one for webhooks, for example `app.example.com` and `in.example.com`. Point an `A` record of each to the server. Don't add `AAAA` records, because HookFlow only listens on IPv4.
- An email provider with SMTP, with your domain verified there. Without email, nobody can sign up.

## First deployment

Run these on the server:

```sh
git clone <repository> hookflow && cd hookflow
sh deploy/create-env.sh app.example.com in.example.com
nano .env.production   # Fill in SMTP_URL and check EMAIL_FROM
docker compose -f compose.prod.yaml --env-file .env.production up -d --build --wait
```

`SMTP_URL` looks like `smtps://user:password@smtp.example.com:465`. Many hosting companies block port 465 on new servers. If emails don't arrive, use another port that your email provider offers. With Resend it is `smtps://resend:<API key>@smtp.resend.com:2465`.

The first command after cloning creates random passwords and keys in `.env.production`. **Copy that file to a password manager now.** Without its `ENCRYPTION_KEY`, webhooks and signing secrets can't be read, not even from a backup.

Open `https://app.example.com` and create an account. Caddy gets the HTTPS certificates by itself, which can take a minute.

## Updating

```sh
git pull
docker compose -f compose.prod.yaml --env-file .env.production up -d --build --wait
```

Migrations run first. Webhooks that arrive while the API restarts wait up to 20 seconds. The worker finishes the deliveries it has started before it stops.

## Backups

The `backup` service saves the database to `backups/` once a day, checks that the file can be read, and keeps two weeks. It also makes one whenever it starts.

**These files are on the same server, so copy them somewhere else every day.** For example, run this from another machine:

```sh
rsync -a user@server:hookflow/backups/ hookflow-backups/
```

Webhook bodies and signing secrets in a backup are encrypted. Names, email addresses and webhook headers are not, so keep backups private.

To restore one, which replaces everything in the database:

```sh
sh deploy/restore.sh backups/hookflow-2026-01-31-030000.dump
```

On a new server, first copy the old `.env.production` there and start HookFlow, then restore. Practice this once before you have customers.

## Checking on it

```sh
docker compose -f compose.prod.yaml --env-file .env.production ps
docker compose -f compose.prod.yaml --env-file .env.production logs --since 1h api worker backup
```

Passwords, signing secrets and webhook addresses are kept out of the logs.

## What protects it

- Only Caddy can be reached from the internet. Postgres and Redis can't be reached from it and can't connect to it.
- The API has its own database login, which row-level security always applies to.
- Deliveries can't go to private addresses. The worker doesn't share a network with the web app or Caddy.
- HookFlow refuses to start in production with the example secrets, without HTTPS, or with `ALLOW_PRIVATE_DESTINATIONS=true`.

## Known limits

- `ENCRYPTION_KEY` can't be replaced yet without losing the data it encrypted.
- Nothing alerts you when something breaks. Until then, let an uptime service watch the dashboard address.
