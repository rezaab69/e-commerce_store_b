# syntax=docker/dockerfile:1
#
# The images of the API and the worker (infrastructure §4, §6.2): one build, two entry points.
# The build context is the repository root:
#
#   docker build --file apps/api/Dockerfile --target api --tag storebuilder-api .
#   docker build --file apps/api/Dockerfile --target worker --tag storebuilder-worker .
#
# Both run as an unprivileged user, read their settings from the environment
# (apps/api/.env.example) and start with APP_ENV=production, which requires HOST,
# PLATFORM_DOMAIN, DATABASE_URL and VALKEY_URL. The image also contains the database package with
# its migrations, which the pre-deploy migration job runs (infrastructure §6.3).

# ---- Build: compile the API, then keep only its production dependencies ----------------------
FROM node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS build

# The version in package.json's packageManager field; tools/ci checks that they agree.
ARG PNPM_VERSION=12.21.0
RUN npm install --global --no-fund --no-audit pnpm@${PNPM_VERSION}

WORKDIR /repo
# Packages first, so this layer is reused until the lockfile changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN pnpm fetch

COPY . .
# --ignore-scripts: the root `prepare` script installs Git hooks, and there is no Git here.
# Dependency build scripts are declined in pnpm-workspace.yaml (allowBuilds) anyway.
RUN pnpm install --frozen-lockfile --offline --ignore-scripts --filter @sb/api... \
 && pnpm --filter @sb/api build
# A fresh production install from the store: `pnpm fetch` put every package of the lockfile into
# node_modules/.pnpm, and a filtered install links what it needs without removing the rest.
RUN rm -rf node_modules apps/*/node_modules packages/*/node_modules themes/*/node_modules \
      tools/*/node_modules e2e/node_modules \
 && pnpm install --frozen-lockfile --offline --ignore-scripts --prod --filter @sb/api...

# ---- Runtime --------------------------------------------------------------------------------
FROM node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS runtime

ENV NODE_ENV=production \
    APP_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000

WORKDIR /app
# The workspace layout is kept: the workspace packages are TypeScript source that Node.js runs
# through type stripping, which it refuses inside node_modules. The files belong to root and are
# read-only for the process.
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/packages ./packages
# The first-party themes: the API validates templates against their manifests (P3-WP2).
COPY --from=build /repo/themes ./themes
COPY --from=build /repo/apps/api/package.json ./apps/api/package.json
COPY --from=build /repo/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /repo/apps/api/dist ./apps/api/dist

WORKDIR /app/apps/api
USER node

# ---- Worker: background jobs ----------------------------------------------------------------
FROM runtime AS worker
# The operators' commands, `pnpm platform`, `events` and `flags`, for a server without the
# repository (P0-WP8): they need the system database, which the worker alone has.
COPY --from=build /repo/apps/api/src ./src
COPY --from=build /repo/apps/api/scripts ./scripts
# The telemetry preload runs first; stack traces are mapped to the TypeScript sources.
CMD ["node", "--enable-source-maps", "--import", "./dist/telemetry.js", "dist/worker.js"]

# ---- API: the HTTP process ------------------------------------------------------------------
FROM runtime AS api
EXPOSE 4000
CMD ["node", "--enable-source-maps", "--import", "./dist/telemetry.js", "dist/main.js"]
