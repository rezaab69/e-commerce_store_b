# syntax=docker/dockerfile:1
#
# The image of the storefront (infrastructure §4, §6.2). The build context is the repository root:
#
#   docker build --file apps/storefront/Dockerfile --tag storebuilder-storefront .
#
# It runs Next.js's self-contained server as an unprivileged user and starts with
# APP_ENV=production, which requires STORES_DOMAIN (apps/storefront/.env.example).

# ---- Build ----------------------------------------------------------------------------------
FROM node:26.13.1-trixie-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc AS build

# The version in package.json's packageManager field; tools/ci checks that they agree.
ARG PNPM_VERSION=12.21.0
RUN npm install --global --no-fund --no-audit pnpm@${PNPM_VERSION}

WORKDIR /repo
# Packages first, so this layer is reused until the lockfile changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN pnpm fetch

COPY . .
# STOREFRONT_OUTPUT makes next.config.ts write the self-contained server (.next/standalone).
ENV NEXT_TELEMETRY_DISABLED=1 \
    STOREFRONT_OUTPUT=standalone
# --ignore-scripts: the root `prepare` script installs Git hooks, and there is no Git here.
RUN pnpm install --frozen-lockfile --offline --ignore-scripts --filter @sb/storefront... \
 && pnpm --filter @sb/storefront build

# ---- Runtime --------------------------------------------------------------------------------
FROM node:26.13.1-trixie-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc AS storefront

# HOSTNAME 0.0.0.0, not a specific address: Next.js 16.4 keeps proxy rewrites inside the server
# only when started on localhost or 0.0.0.0 (tech stack §3.9).
ENV NODE_ENV=production \
    APP_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    NEXT_TELEMETRY_DISABLED=1

WORKDIR /app
# The traced server with only the files it needs, and the static assets it serves. The files
# belong to root; only the cache directory is writable by the process.
COPY --from=build /repo/apps/storefront/.next/standalone ./
COPY --from=build /repo/apps/storefront/.next/static ./apps/storefront/.next/static
# The curated fonts the build copied to public/fonts (P3.8.5).
COPY --from=build /repo/apps/storefront/public ./apps/storefront/public
RUN mkdir -p apps/storefront/.next/cache && chown node:node apps/storefront/.next/cache

USER node
EXPOSE 3000
# Stack traces in logs and error reports point at the sources: the build writes server source maps.
CMD ["node", "--enable-source-maps", "apps/storefront/server.js"]
