#!/usr/bin/env bash
# Starts the API with its worker and the storefront in the background for the storefront quality
# and visual jobs, then waits until they answer. `start-servers.sh production` runs the built
# storefront (`next start`) and the built admin, after their builds; `start-servers.sh dev` runs
# the storefront's development server, as `pnpm dev` does. Their output goes to the logs/ folder,
# which the jobs upload when they fail.
set -euo pipefail

mode="${1:?production or dev}"
mkdir -p logs

pnpm --filter @sb/api dev > logs/api.log 2>&1 &
case "$mode" in
  production)
    pnpm --filter @sb/storefront start > logs/storefront.log 2>&1 &
    pnpm --filter @sb/admin preview --port 5173 > logs/admin.log 2>&1 &
    ;;
  dev) pnpm --filter @sb/storefront dev > logs/storefront.log 2>&1 & ;;
  *) echo "unknown mode: $mode" >&2; exit 2 ;;
esac

wait_for() {
  local name="$1" url="$2"
  for _ in $(seq 1 120); do
    if curl -fs -o /dev/null "$url"; then
      echo "$name answers at $url"
      return 0
    fi
    sleep 1
  done
  echo "$name did not answer at $url within 120 s" >&2
  return 1
}

wait_for API http://127.0.0.1:4000/healthz
wait_for storefront http://127.0.0.1:3000/healthz
if [ "$mode" = production ]; then wait_for admin http://127.0.0.1:5173/; fi
