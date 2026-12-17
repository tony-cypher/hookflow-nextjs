# HookFlow

Receives webhooks, stores them safely, and delivers them to your application with retries and replay.

HookFlow delivers **at least once**. Duplicates can happen, so receivers should handle the same event twice safely.

**Status:** HookFlow receives, stores, delivers, retries and replays webhooks, and can run on a server. See [Deploying HookFlow](docs/deployment.md).

## Run it locally

You need Node.js 24+, pnpm and Docker.

```sh
pnpm install
cp .env.example .env
pnpm services:up   # Postgres, Redis and a test email inbox
pnpm db:migrate
pnpm dev
```

| Service                | Address                            |
| ---------------------- | ---------------------------------- |
| Web                    | http://localhost:3000              |
| Emails sent by the app | http://localhost:8025              |
| API                    | http://localhost:4000/health/ready |

## Layout

| Path              | Contents                                              |
| ----------------- | ----------------------------------------------------- |
| `apps/api`        | HTTP API (Fastify)                                    |
| `apps/worker`     | Schedules and sends deliveries (BullMQ)               |
| `apps/web`        | Dashboard (Next.js)                                   |
| `packages/db`     | Database schema, migrations and client (Drizzle)      |
| `packages/config` | Environment variables, encryption, safe error logging |
| `deploy`          | HTTPS proxy, backups and restore for production       |

Node runs the backend TypeScript directly, so the backend has no build step.

## How tenants are kept apart

- The API connects to Postgres as `hookflow_app`, a role that row-level security applies to. Outside `withTenant()`, tenant tables look empty to it.
- Foreign keys include the organization, so a row can't point at another tenant's data.
- A new table with an `organization_id` needs `tenantIsolation()` in the schema. A test fails without it.
- In production, the API's database login can't do anything except act as `hookflow_app`.
- `createOwnerDb()` sees every tenant. Use it only for migrations, tests and trusted background jobs.

## How webhooks are received

Providers send webhooks to `/in/<token>` on the API. Each source has its own token.

1. The signature is checked against the exact bytes received. Nothing unsigned is saved.
2. The event, its deliveries and their outbox rows are saved in one transaction.
3. Only then does the provider get a success answer. If saving fails, it gets an error and tries again.

| Source          | Signature                                   | How duplicates are spotted             |
| --------------- | ------------------------------------------- | -------------------------------------- |
| Stripe          | `Stripe-Signature`, at most 5 minutes old   | Event ID                               |
| Paystack        | `Paystack-Signature`, at most 5 minutes old | Identical body                         |
| Another service | HMAC-SHA256 in a header you choose          | A header you choose, or identical body |

Paystack's older `X-Paystack-Signature` isn't supported, because checking it needs your Paystack secret key. Generate a webhook signing secret in the Paystack dashboard instead.

Signing secrets and webhook bodies are encrypted with `ENCRYPTION_KEY`. Headers aren't. If you lose that key, saved events can't be read or sent, and every secret has to be replaced.

To try a source with the local services running, set `SECRET` and `URL` to its signing secret and address:

```sh
BODY='{"event":"charge.success","data":{"id":1}}'; TIME=$(date +%s)
SIGNATURE=$(printf '%s.%s' "$TIME" "$BODY" | openssl dgst -sha512 -hmac "$SECRET" | awk '{print $NF}')
curl "$URL" -H "Paystack-Signature: t=$TIME,v1=whk_test:$SIGNATURE" -d "$BODY"
```

## How webhooks are delivered

Postgres decides what is sent and when. Redis only hands work to the workers, so losing its data loses no webhooks.

1. The scheduler in `apps/worker` finds deliveries that are due, gives each a 5-minute lease and puts it in Redis.
2. A worker sends the original body to the destination. An answer from 200 to 299 is a success. Anything else is a failure, including a redirect.
3. After a failure, it tries again about 30 seconds, 2 minutes, 8 minutes, 32 minutes, 2 hours, 9 hours and 12 hours later. After 8 attempts the delivery is marked `dead`.
4. If a worker crashes, the delivery is sent again. This is why duplicates can happen.

Each destination gets at most 10 deliveries at once and each organization 50, so one slow endpoint can't hold up everyone else.

In production, deliveries only go to public internet addresses. This stops customers from using HookFlow to reach private networks. `ALLOW_PRIVATE_DESTINATIONS=true` turns that protection off so you can test with `localhost`. Never set it in production.

### Receiving deliveries in your application

Requests are signed using the [Standard Webhooks](https://www.standardwebhooks.com) format, so you can check them with its libraries. Each destination has its own signing secret, shown on the source page.

```js
import { Webhook } from 'standardwebhooks';

// rawBody is the body as text, before any JSON parsing. This throws if the signature is wrong.
const event = new Webhook(process.env.HOOKFLOW_SECRET).verify(rawBody, request.headers);
```

`webhook-id` stays the same on every attempt. Save it once you have handled the event, and skip IDs you have already saved.

### Replacing a signing secret

After you replace the secret of a source or a destination, the old one works for another 24 hours. Deliveries carry two signatures in that time, and Standard Webhooks libraries accept either one. If the old secret has leaked, choose **Stop it now** on the source page.

## Failed events and replay

The **Events** page of a project lists everything it received. The **Failed** filter is the dead letter queue: deliveries that used up all their attempts.

- **Send again** creates a new delivery with its own retries. The failed one stays in the history.
- **Retry now** brings a planned retry forward.
- Only one delivery per event and destination can be unfinished. A database index enforces this, so a double click can't send an event twice.
- A replay has the same `webhook-id` as the original, so save that ID only after your code has handled the event. Otherwise it would skip the replay.
- Members can see events. Only owners and admins can replay them.

## Limits

Requests over a limit get a 429 answer with a `Retry-After` header. The numbers are in `apps/api/src/rate-limit.ts`.

| What                                  | Limit          |
| ------------------------------------- | -------------- |
| Webhooks for one source               | 3,000 a minute |
| Webhook data for one organization     | 200 MB a day   |
| Dashboard requests by one user        | 600 a minute   |
| Requests with one API key             | 300 a minute   |
| Sign-in attempts from one address     | 10 a minute    |
| Emails to one person, such as a reset | 5 an hour      |

Redis counts the requests. If Redis is down, nothing is limited, because losing webhooks would be worse.

## What is kept, and for how long

| What                         | Deleted after                         |
| ---------------------------- | ------------------------------------- |
| Events with their deliveries | `EVENT_RETENTION_DAYS`, 30 by default |
| Activity                     | A year                                |
| Replaced signing secrets     | A day                                 |

The **Activity** page shows owners and admins who changed what: members, projects, API keys, sources, destinations, secrets and replays. The API can add entries but can't change or delete them.

## Common commands

| Command                            | What it does                                                              |
| ---------------------------------- | ------------------------------------------------------------------------- |
| `pnpm check`                       | Runs formatting, lint, type checks and tests. Needs the services running. |
| `pnpm db:generate --name <change>` | Creates a migration after you edit `packages/db/src/schema.ts`            |
| `pnpm db:migrate`                  | Applies migrations                                                        |
| `pnpm services:down`               | Stops Postgres and Redis and keeps their data                             |
