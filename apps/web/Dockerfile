FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.33.4 --activate
ENV PNPM_HOME="/pnpm"
# Pin the pnpm content-addressable store to /pnpm/store so the BuildKit
# cache mount below actually persists it. PNPM_HOME on its own does NOT
# move the store — pnpm defaults to ~/.local/share/pnpm/store regardless,
# which is outside the cache mount and meant every prior build showed
# `reused 0` and re-downloaded all ~1300 packages.
ENV PNPM_CONFIG_STORE_DIR="/pnpm/store"
WORKDIR /app

# ---------- deps: install pnpm workspace deps once, reused by dev + build ----------
FROM base AS deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
# pnpm checks patched dependencies on every install, filtered ones included.
COPY patches/ patches/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/api/package.json packages/api/
COPY packages/jobs/package.json packages/jobs/
COPY packages/emails/package.json packages/emails/
COPY packages/scrapers/package.json packages/scrapers/
COPY packages/shared/package.json packages/shared/
COPY packages/observability/package.json packages/observability/
COPY packages/mcp/package.json packages/mcp/
# Cache mount keeps the pnpm content-addressable store across builds so a
# re-deploy reuses ~1300 packages instead of redownloading them. The
# --filter web... scope drops the mobile-only deps (Expo / RN / Metro /
# Maestro) that the web container never executes — they're the long tail
# that turns a 2 min install into a 15 min one when registry edges flake.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter web...

# ---------- dev: source bind-mounted at runtime; server.mjs runs `next dev` ----------
# Also the `tools` service in infra/docker-compose.prod.yml: a full workspace
# (pnpm, tsx, every package's scripts) for one-off operator scripts that the
# slim prod image can't run.
FROM deps AS dev
COPY . .
EXPOSE 3001
CMD ["node", "apps/web/server.mjs"]

# ---------- build: full source + `next build` ----------
FROM deps AS build
COPY . .
# The turbopack cache under .next/cache is ~170 MB and never reused (this
# layer rebuilds on every commit), so drop it before the layer is written to
# the GHA build cache. The bundled migrator replaces drizzle-kit in prod.
RUN pnpm --filter web build \
    && rm -rf apps/web/.next/cache \
    && pnpm --filter @showbook/db bundle:migrate

# ---------- prod: Next standalone output only ----------
# `output: "standalone"` traces the files the server actually imports, so
# this stage carries ~85 MB of app + node_modules instead of the full
# workspace install, source tree and build cache. The stock standalone
# server.js replaces server.mjs here: server.mjs only adds HTTPS when
# /app/certs exists, which the prod image never has.
FROM node:22-alpine AS prod
WORKDIR /app
ENV NODE_ENV=production
# Docker sets HOSTNAME to the container id; server.js binds to it, so pin
# it to all interfaces for the published port and the healthcheck.
ENV HOSTNAME=0.0.0.0
ENV PORT=3001
# Without this, standalone server.js installs its own SIGTERM handler that
# calls process.exit(143) right away, cutting off instrumentation.ts's
# graceful pg-boss stop + log flush. server.mjs never installed one.
ENV NEXT_MANUAL_SIG_HANDLE=true
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
COPY --from=build /app/packages/db/dist/migrate.mjs ./migrate/migrate.mjs
COPY --from=build /app/packages/db/drizzle ./migrate/drizzle
# Last, so a new commit reuses every layer above. Shown by /api/health and in the log.
ARG REVISION=
ENV APP_REVISION=$REVISION
EXPOSE 3001
CMD ["node", "apps/web/server.js"]
