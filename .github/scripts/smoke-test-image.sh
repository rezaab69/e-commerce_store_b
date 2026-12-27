#!/usr/bin/env bash
# Smoke test of a freshly built container image (ci.yml, job "Container image"): the process
# runs as an unprivileged user, starts with nothing but its documented settings, and answers.
# Placeholder addresses point at closed ports: readiness would fail, liveness must not.
#
# Usage: smoke-test-image.sh <api|worker|storefront|admin|platform-admin|web> <image>
set -euo pipefail

kind="$1"
image="$2"
name="smoke-${kind}"

uid="$(docker run --rm --entrypoint id "$image" -u)"
if [ "$uid" = "0" ]; then
  echo "${image} runs as root" >&2
  exit 1
fi
echo "${image} runs as user ${uid}"

cleanup() {
  docker logs "$name" 2>&1 | tail -n 40 || true
  docker rm --force "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

backend_settings=(
  --env PLATFORM_DOMAIN=storebuilder.example
  --env STORES_DOMAIN=stores.storebuilder.example
  --env ADMIN_URL=https://admin.storebuilder.example
  --env DATABASE_URL=postgres://smoke:smoke@127.0.0.1:1/smoke
  --env VALKEY_URL=redis://127.0.0.1:1
  --env SMTP_URL=smtp://127.0.0.1:1
  --env 'EMAIL_FROM=StoreBuilder <no-reply@storebuilder.example>'
  --env STORAGE_ENDPOINT=http://127.0.0.1:1
  --env STORAGE_BUCKET=storebuilder-media
  --env STORAGE_ACCESS_KEY_ID=smoke
  --env STORAGE_SECRET_ACCESS_KEY=smoke-secret-smoke
  --env IMGPROXY_URL=https://cdn.stores.storebuilder.example
  --env IMGPROXY_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef # gitleaks:allow (the public development key)
  --env IMGPROXY_SALT=fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210
  --env MEILISEARCH_URL=http://127.0.0.1:1
  --env MEILISEARCH_API_KEY=smoke-search-key-smoke
  --env STOREFRONT_SERVICE_KEYS=smoke:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef # gitleaks:allow (a made-up key)
  --env PREVIEW_TOKEN_KEYS=smoke:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210 # gitleaks:allow (a made-up key)
  --env CREDENTIAL_KEYS=smoke:00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff # gitleaks:allow (a made-up key)
)

# Waits until the URL answers 200, for at most 60 seconds.
wait_for() {
  for _ in $(seq 1 60); do
    if curl --silent --fail --output /dev/null "$1"; then
      echo "${1} answered"
      return 0
    fi
    sleep 1
  done
  echo "${1} did not answer within 60 seconds" >&2
  return 1
}

case "$kind" in
  api)
    docker run --detach --name "$name" --publish 127.0.0.1:4000:4000 "${backend_settings[@]}" "$image"
    wait_for http://127.0.0.1:4000/healthz
    ;;
  worker)
    # The worker's scheduled jobs also need the system role's address.
    docker run --detach --name "$name" "${backend_settings[@]}" \
      --env SYSTEM_DATABASE_URL=postgres://smoke:smoke@127.0.0.1:1/smoke "$image"
    sleep 10
    if [ "$(docker inspect --format '{{.State.Running}}' "$name")" != "true" ]; then
      echo "the worker stopped" >&2
      exit 1
    fi
    echo "the worker is running"
    ;;
  storefront)
    docker run --detach --name "$name" --publish 127.0.0.1:3000:3000 \
      --env STORES_DOMAIN=stores.example --env API_URL=http://127.0.0.1:1 \
      --env ADMIN_URL=https://admin.storebuilder.example \
      --env VALKEY_URL=redis://127.0.0.1:1 \
      --env STOREFRONT_SERVICE_KEYS=smoke:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef `# gitleaks:allow (a made-up key)` \
      "$image"
    wait_for http://127.0.0.1:3000/healthz
    # The API is unreachable: the storefront stays alive and says so on its API check.
    status="$(curl --silent --output /dev/null --write-out '%{http_code}' \
      --header 'Host: unknown.stores.example' http://127.0.0.1:3000/healthz/api)"
    if [ "$status" != "503" ]; then
      echo "the API check answered ${status}, expected 503" >&2
      exit 1
    fi
    echo "the API check answered 503"
    # The domain itself is no store: the platform's 404, not a 500 (tech stack §3.9).
    status="$(curl --silent --output /dev/null --write-out '%{http_code}' \
      --header 'Host: stores.example' http://127.0.0.1:3000/products/lamp)"
    if [ "$status" != "404" ]; then
      echo "the stores domain answered ${status}, expected 404" >&2
      exit 1
    fi
    echo "the stores domain answered 404"
    # Without the API, a store host cannot be resolved: the platform's 503, not a 500.
    status="$(curl --silent --output /dev/null --write-out '%{http_code}' \
      --header 'Host: unknown.stores.example' http://127.0.0.1:3000/products/lamp)"
    if [ "$status" != "503" ]; then
      echo "a store host without the API answered ${status}, expected 503" >&2
      exit 1
    fi
    echo "a store host without the API answered 503"
    ;;
  admin)
    if docker run --rm "$image" 2>/dev/null; then
      echo "the admin started without VITE_STORES_DOMAIN" >&2
      exit 1
    fi
    # As a deployment runs it: without any capability.
    docker run --detach --name "$name" --publish 127.0.0.1:8080:8080 --cap-drop ALL \
      --env VITE_STORES_DOMAIN=stores.example "$image"
    wait_for http://127.0.0.1:8080/healthz
    curl --silent --fail http://127.0.0.1:8080/config.js | grep -F '"VITE_STORES_DOMAIN":"stores.example"'
    # An address of the app is its page; a file that is gone is not.
    curl --silent --fail http://127.0.0.1:8080/stores/any | grep -F '<div id="root">'
    status="$(curl --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:8080/assets/gone.js)"
    if [ "$status" != "404" ]; then
      echo "a missing file answered ${status}, expected 404" >&2
      exit 1
    fi
    ;;
  platform-admin)
    docker run --detach --name "$name" --publish 127.0.0.1:8080:8080 --cap-drop ALL "$image"
    wait_for http://127.0.0.1:8080/healthz
    curl --silent --fail http://127.0.0.1:8080/stores/any | grep -F '<div id="root">'
    curl --silent --head http://127.0.0.1:8080/ | grep -i "^content-security-policy: default-src 'self'"
    ;;
  web)
    docker run --detach --name "$name" --publish 127.0.0.1:3001:3001 --cap-drop ALL \
      --env WEB_URL=https://storebuilder.example --env API_URL=http://127.0.0.1:1 \
      --env ADMIN_URL=https://admin.storebuilder.example \
      --env DEMO_URL=https://stores.storebuilder.example "$image"
    wait_for http://127.0.0.1:3001/healthz
    # Without the API, the pages still answer; the help center's articles are in the image.
    curl --silent --fail http://127.0.0.1:3001/en/pricing | grep -F '<html lang="en"'
    curl --silent --fail http://127.0.0.1:3001/fa/help/products | grep -F 'dir="rtl"'
    ;;
  *)
    echo "unknown image kind: ${kind}" >&2
    exit 2
    ;;
esac
