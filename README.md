# HookFlow

Receives webhooks, stores them safely, and delivers them to your application with retries and replay.

HookFlow delivers **at least once**. Duplicates can happen, so receivers should handle the same event twice safely.

**Status:** accounts, organizations, projects and API keys work. Webhooks can't be received or delivered yet.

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

| Path              | Contents                                         |
| ----------------- | ------------------------------------------------ |
| `apps/api`        | HTTP API (Fastify)                               |
| `apps/worker`     | Background jobs (BullMQ)                         |
| `apps/web`        | Dashboard (Next.js)                              |
| `packages/db`     | Database schema, migrations and client (Drizzle) |
| `packages/config` | Environment variable validation                  |

Node runs the backend TypeScript directly, so the backend has no build step.

## How tenants are kept apart

- The API connects to Postgres as `hookflow_app`, a role that row-level security applies to. Outside `withTenant()`, tenant tables look empty to it.
- Foreign keys include the organization, so a row can't point at another tenant's data.
- A new table with an `organization_id` needs `tenantIsolation()` in the schema. A test fails without it.
- `createOwnerDb()` sees every tenant. Use it only for migrations, tests and trusted background jobs.

## Common commands

| Command                            | What it does                                                              |
| ---------------------------------- | ------------------------------------------------------------------------- |
| `pnpm check`                       | Runs formatting, lint, type checks and tests. Needs the services running. |
| `pnpm db:generate --name <change>` | Creates a migration after you edit `packages/db/src/schema.ts`            |
| `pnpm db:migrate`                  | Applies migrations                                                        |
| `pnpm services:down`               | Stops Postgres and Redis and keeps their data                             |
