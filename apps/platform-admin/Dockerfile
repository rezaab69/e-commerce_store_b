# syntax=docker/dockerfile:1
#
# The image of the platform console (P7-WP4; infrastructure §4): its static files and the server that
# hands them out. The build context is the repository root:
#
#   docker build --file apps/platform-admin/Dockerfile --tag storebuilder-platform-admin .
#
# It has no settings: it finds the API at /api on its own origin, in every environment.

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
# --ignore-scripts: the root `prepare` script installs Git hooks, and there is no Git here.
RUN pnpm install --frozen-lockfile --offline --ignore-scripts --filter @sb/platform-admin... \
 && pnpm --filter @sb/platform-admin build

# ---- Runtime --------------------------------------------------------------------------------
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS platform-admin

COPY apps/platform-admin/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/platform-admin/dist /srv
# The binary may bind low ports by a file capability, which a container without capabilities may
# not run; port 8080 needs none.
RUN apk add --no-cache --virtual .caps libcap && setcap -r /usr/bin/caddy && apk del .caps

USER 1000:1000
EXPOSE 8080
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
