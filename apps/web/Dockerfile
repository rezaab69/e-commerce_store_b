# syntax=docker/dockerfile:1
#
# The image of the platform's own site (infrastructure §4, §6.2). The build context is the repository root:
#
#   docker build --file apps/web/Dockerfile --tag storebuilder-web .
#
# It runs Next.js's self-contained server as an unprivileged user and starts with
# APP_ENV=production, which requires the addresses in apps/web/.env.example.

# ---- Build ----------------------------------------------------------------------------------
FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build

# The version in package.json's packageManager field; tools/ci checks that they agree.
ARG PNPM_VERSION=12.21.0
RUN npm install --global --no-fund --no-audit pnpm@${PNPM_VERSION}

WORKDIR /repo
# Packages first, so this layer is reused until the lockfile changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN pnpm fetch

COPY . .
# WEB_OUTPUT makes next.config.ts write the self-contained server (.next/standalone).
ENV NEXT_TELEMETRY_DISABLED=1 \
    WEB_OUTPUT=standalone
# --ignore-scripts: the root `prepare` script installs Git hooks, and there is no Git here.
RUN pnpm install --frozen-lockfile --offline --ignore-scripts --filter @sb/web... \
 && pnpm --filter @sb/web build

# ---- Runtime --------------------------------------------------------------------------------
FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS web

# HOSTNAME 0.0.0.0, not a specific address: Next.js 16.4 keeps proxy rewrites inside the server
# only when started on localhost or 0.0.0.0 (tech stack §3.9).
ENV NODE_ENV=production \
    APP_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3001 \
    NEXT_TELEMETRY_DISABLED=1

WORKDIR /app
# The traced server with only the files it needs, and the static assets it serves. The files
# belong to root; only the cache directory is writable by the process.
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
# The pictures of the themes.
COPY --from=build /repo/apps/web/public ./apps/web/public
RUN mkdir -p apps/web/.next/cache && chown node:node apps/web/.next/cache

USER node
EXPOSE 3001
# Stack traces in logs and error reports point at the sources: the build writes server source maps.
CMD ["node", "--enable-source-maps", "apps/web/server.js"]
