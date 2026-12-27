#!/usr/bin/env bash
# Rehearses the server on this machine (P0-WP8): a first deployment, the next one, two that fail,
# a rollback, a backup and a restore, with the real scripts and images, names and ports of its own,
# and certificates of its own authority. It needs root, Docker, and the five images built and
# tagged `rehearsal`:
#
#   sudo infra/staging/rehearse.sh storebuilder      storebuilder-api:rehearsal, -worker, …
#
# KEEP=1 leaves everything running at the end; otherwise all of it is removed.
set -euo pipefail

image=${1:?the images, such as storebuilder for storebuilder-api:rehearsal}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(mktemp -d "${TMPDIR:-/tmp}/storebuilder-rehearsal.XXXXXX")
export SB_ROOT=$root SB_PREFIX=sb-rehearsal SB_HEALTH_STABLE=5
export SB_MAIL_PORT=18025 SB_TRACES_PORT=18686 SB_PROMETHEUS_PORT=18090 SB_ALERTS_PORT=18093 SB_DASHBOARDS_PORT=18300
commit() { printf "$1%.0s" $(seq 40); }
first=$(commit a) second=$(commit b) stops=$(commit c) misbehaves=$(commit d)

cleanup() {
  local code=$? project
  if [ -n "${KEEP:-}" ]; then echo "Kept: SB_ROOT=$root SB_PREFIX=$SB_PREFIX"; exit "$code"; fi
  for project in app-a app-b platform; do
    docker ps --all --quiet --filter "label=com.docker.compose.project=$SB_PREFIX-$project" | xargs -r docker rm --force >/dev/null
  done
  docker volume ls --quiet | grep "^$SB_PREFIX-" | xargs -r docker volume rm >/dev/null
  docker network ls --format '{{.Name}}' | grep "^$SB_PREFIX-" | xargs -r docker network rm >/dev/null
  docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^$image-[a-z]+:([abcd])\\1{39}$" | xargs -r docker image rm >/dev/null
  rm -rf "$root"
  exit "$code"
}
trap cleanup EXIT

run() { "$here/bin/storebuilder-shim" "$@" </dev/null; }
title() { printf '\n######## %s\n' "$*"; }
is_live() { [ "$(cut -d' ' -f2 "$root/state/live")" = "$1" ] || { echo "$1 is not live" >&2; exit 1; }; }
must_fail() {
  local output
  if output=$("${@:2}" 2>&1); then echo "This should have failed" >&2; exit 1; fi
  printf '%s\n' "$output" | tail -n 25
  grep -q "$1" <<<"$output" || { echo "It did not say: $1" >&2; exit 1; }
}

mkdir -p "$root/config"
cat >"$root/config/site.env" <<EOF
PLATFORM_DOMAIN=staging.example.com
STORES_DOMAIN=stores-staging.example.net
IMAGE=$image
TLS=internal
HTTP_PORT=18080
HTTPS_PORT=18443
EOF
for kind in api worker storefront web admin platform-admin release; do
  for release in "$first" "$second" "$stops" "$misbehaves"; do
    docker tag "$image-$kind:rehearsal" "$image-$kind:$release"
  done
done
# One release whose worker stops, and one whose storefront says it is healthy and fails every page.
docker build --quiet --tag "$image-worker:$stops" - >/dev/null <<EOF
FROM $image-worker:rehearsal
CMD ["node", "-e", "setTimeout(() => process.exit(1), 2000)"]
EOF
docker build --quiet --tag "$image-storefront:$misbehaves" - >/dev/null <<EOF
FROM $image-storefront:rehearsal
CMD ["node", "-e", "require('node:http').createServer((q, r) => { r.statusCode = q.url.startsWith('/healthz') ? 200 : 500; r.end(); }).listen(3000)"]
EOF

title "The first deployment"
run deploy "$first"
is_live "$first"

title "The next one, with visitors"
site=stores-staging.example.net
ask() { curl --silent --output /dev/null --max-time 10 --write-out '%{http_code}' --cacert "$root/run/authority/root.crt" --resolve "*:18443:127.0.0.1" "https://$1:18443$2" || true; }
(
  while [ ! -f "$root/visited" ]; do
    printf '%s %s\n' "$(ask "staging-check.$site" /products/check-lamp)" "$(ask admin.staging.example.com /api/readyz)"
    sleep 0.2
  done >"$root/visits"
) &
run deploy "$second"
touch "$root/visited"
wait $!
is_live "$second"
if grep -qv '^200 200$' "$root/visits"; then
  echo "Visitors saw the switch:" >&2
  sort "$root/visits" | uniq -c >&2
  exit 1
fi
echo "ok  $(wc -l <"$root/visits") visits during the deployment, all answered"

title "The console of the platform's staff"
[ "$(ask console.staging.example.com /)" = 200 ]
# Nobody is signed in: the API answers there, and refuses.
[ "$(ask console.staging.example.com /api/platform/v1/session)" = 401 ]
echo ok

title "The platform's own site"
# An address without a language leads to one with it.
[ "$(ask staging.example.com /)" = 307 ]
[ "$(ask staging.example.com /en)" = 200 ]
[ "$(ask staging.example.com /fa/pricing)" = 200 ]
[ "$(ask staging.example.com /.well-known/security.txt)" = 200 ]
echo ok

title "Certificates are made for stores that exist, and for no other name"
[ "$(ask "cdn.$site" /)" != 000 ]
[ "$(ask "nobody.$site" /)" = 000 ] || { echo "nobody.$site got a certificate" >&2; exit 1; }
echo ok

title "One whose worker stops: the live release is not touched"
must_fail 'was not touched' run deploy "$stops"
is_live "$second"

title "One that fails its check after the switch: it is rolled back by itself"
must_fail 'Rolled back' run deploy "$misbehaves"
is_live "$second"
run check

title "A rollback by hand"
run rollback
is_live "$first"

title "A backup, and a restore of it beside the live database"
run backup
run check
run restore

title "The restored database takes over"
run restore --activate
is_live "$first"
run watch
grep . "$root/run/metrics/storebuilder.prom"

title "The deploy key can deploy, and nothing else"
for asked in 'id' 'deploy main' "deploy $first; id" "rollback $first"; do
  SSH_ORIGINAL_COMMAND=$asked must_fail 'may only run' "$here/bin/storebuilder-shim" ssh
done
echo ok

title "Nothing secret is in what a release or a log holds"
secrets=$(cut -d= -f2- "$root/config/secrets.env" | sed 's/^k1://')
for id in $(docker ps --quiet --filter "name=$SB_PREFIX-"); do
  if docker logs "$id" 2>&1 | grep -qF "$secrets"; then
    echo "The log of $(docker inspect --format '{{.Name}}' "$id") holds a secret" >&2
    exit 1
  fi
done
run status
printf '\nThe rehearsal passed.\n'
