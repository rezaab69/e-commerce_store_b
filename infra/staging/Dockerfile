# syntax=docker/dockerfile:1
#
# The files a server needs to run one release (P0.8.2, ADR-023): the scripts, the compose files, the
# edge, the alerts and the tasks of a deployment, versioned and moved with the application's
# images. It is never run: the server copies /release out of it. The build context is the
# repository root:
#
#   docker build --file infra/staging/Dockerfile --tag storebuilder-release .
FROM scratch AS release

COPY infra/staging/compose.platform.yaml infra/staging/compose.app.yaml /release/
COPY infra/staging/bin/storebuilder infra/staging/bin/backups.sh /release/bin/
COPY infra/staging/caddy /release/caddy
COPY infra/staging/postgres /release/postgres
COPY infra/docker/postgres/bootstrap.sql /release/postgres/bootstrap.sql
COPY infra/staging/monitoring /release/monitoring
COPY infra/docker/telemetry/config.yaml /release/monitoring/telemetry.yaml
COPY infra/alerts/commerce.yaml infra/alerts/platform.yaml /release/monitoring/alerts/
# They run in the API's image, whose packages they use.
COPY tools/infra/src/search.ts tools/infra/src/storage.ts /release/tasks/
COPY tools/infra/src/deployed /release/tasks/deployed
