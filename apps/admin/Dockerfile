# syntax=docker/dockerfile:1
#
# The image of the admin (infrastructure §4, §6.2; P0.8.3): its static files and the server that
# hands them out. The build context is the repository root:
#
#   docker build --file apps/admin/Dockerfile --tag storebuilder-admin .
#
# One build serves every environment. Its settings, which are public, are the container's
# environment (apps/admin/.env.example): VITE_STORES_DOMAIN is required, VITE_API_BASE_URL and
# VITE_STOREFRONT_URL have defaults; VITE_WEB_URL, VITE_SUPPORT_EMAIL and VITE_STATUS_URL are
# optional.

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
# --ignore-scripts: the root `prepare` script installs Git hooks, and there is no Git here.
RUN pnpm install --frozen-lockfile --offline --ignore-scripts --filter @sb/admin... \
 && pnpm --filter @sb/admin build

# ---- Runtime --------------------------------------------------------------------------------
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS admin

ENV VITE_API_BASE_URL=/api \
    VITE_STOREFRONT_URL=https://{domain}

COPY apps/admin/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/admin/dist /srv
# The binary may bind low ports by a file capability, which a container without capabilities may
# not run; port 8080 needs none.
RUN apk add --no-cache --virtual .caps libcap && setcap -r /usr/bin/caddy && apk del .caps

USER 1000:1000
EXPOSE 8080
# Without the stores domain the app would show merchants wrong addresses: do not start.
CMD ["sh", "-c", ": \"${VITE_STORES_DOMAIN:?is required}\" && exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile"]
