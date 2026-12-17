# syntax=docker/dockerfile:1

FROM node:24-alpine AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.8.1
# Only the manifests first, so a code change does not install everything again.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/

FROM base AS backend-files
RUN pnpm install --frozen-lockfile --prod --filter '@hookflow/api...' --filter '@hookflow/worker...'
COPY packages packages
COPY apps/api apps/api
COPY apps/worker apps/worker

# The API, the worker and the migrations. Compose chooses which one to run.
FROM node:24-alpine AS backend
ENV NODE_ENV=production
WORKDIR /app
COPY --from=backend-files /app ./
USER node

FROM base AS web-build
RUN pnpm install --frozen-lockfile --filter '@hookflow/web...'
COPY packages packages
COPY apps/web apps/web
ENV API_URL=http://api:4000
RUN pnpm --filter @hookflow/web run build

FROM node:24-alpine AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 API_URL=http://api:4000
WORKDIR /app
COPY --from=web-build /app/apps/web/.next/standalone ./
COPY --from=web-build /app/apps/web/.next/static apps/web/.next/static
USER node
CMD ["node", "apps/web/server.js"]
