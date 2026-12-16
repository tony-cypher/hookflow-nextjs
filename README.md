# HookFlow

Receives webhooks, stores them safely, and delivers them to your application with retries and replay.

HookFlow delivers **at least once**. Duplicates can happen, so receivers should handle the same event twice safely.

**Status:** foundation only. Webhooks can't be received or delivered yet.

## Run it locally

You need Node.js 24+, pnpm and Docker.

```sh
pnpm install
cp .env.example .env
pnpm services:up   # Postgres on port 5433, Redis on port 6379
pnpm db:migrate
pnpm dev
```

| Service | Address                            |
| ------- | ---------------------------------- |
| Web     | http://localhost:3000              |
| API     | http://localhost:4000/health/ready |

## Layout

| Path              | Contents                                         |
| ----------------- | ------------------------------------------------ |
| `apps/api`        | HTTP API (Fastify)                               |
| `apps/worker`     | Background jobs (BullMQ)                         |
| `apps/web`        | Dashboard (Next.js)                              |
| `packages/db`     | Database schema, migrations and client (Drizzle) |
| `packages/config` | Environment variable validation                  |

Node runs the backend TypeScript directly, so the backend has no build step.

## Common commands

| Command                            | What it does                                                              |
| ---------------------------------- | ------------------------------------------------------------------------- |
| `pnpm check`                       | Runs formatting, lint, type checks and tests. Needs the services running. |
| `pnpm db:generate --name <change>` | Creates a migration after you edit `packages/db/src/schema.ts`            |
| `pnpm db:migrate`                  | Applies migrations                                                        |
| `pnpm services:down`               | Stops Postgres and Redis and keeps their data                             |
