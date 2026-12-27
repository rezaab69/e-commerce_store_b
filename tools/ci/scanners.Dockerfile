# The scanners and test tools of the pipeline, one stage each, pinned by digest. Nothing builds this file:
# tools/ci/src/scanners.ts reads the image of each stage, and Dependabot's Docker updater proposes
# new versions here like for any other image (.github/dependabot.yml).

# Secret scanning of the Git history (pnpm security:secrets).
FROM zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f AS gitleaks

# Static analysis of the code (pnpm security:code).
FROM semgrep/semgrep:1.189.0@sha256:2408c330d17e5454690bb878ecbe48161ca20dca131c763128f0dc4b01e27d40 AS semgrep

# The workflows: actionlint for correctness, zizmor for security (pnpm security:workflows).
FROM rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667 AS actionlint
FROM ghcr.io/zizmorcore/zizmor:1.33.1@sha256:ecd3ffe6158de1322e05a044ed43749bee12b1dccb7e1a7859bc6ac4b2a1c516 AS zizmor

# Breaking changes between OpenAPI documents (pnpm api:diff).
FROM tufin/oasdiff:v1.46.0@sha256:67581554d27e2ea46d16723da327be473d4d5480541f57dabb91fee8a7ae06cf AS oasdiff

# Lab performance budgets of store pages: Lighthouse CI with Chrome (pnpm --filter @sb/e2e
# test:quality, P3.10.1).
FROM patrickhulce/lhci-client:0.18.0@sha256:97ef89fffdf610a7ab45989f785ca30821baf64415a3d9dfe8291e3e044f4fd8 AS lighthouse

# Load tests of the storefront (pnpm load:storefront, P3.10.4).
FROM grafana/k6:1.8.3@sha256:2cd9cd09e4119340a122aaf06f30cf3009c19db23b87954909fba0d3eda58e08 AS k6

# The alert rules and their tests: promtool (pnpm alerts:check, P4.12.4).
FROM prom/prometheus:v3.17.0@sha256:a6f2ddb4d32d78318cb4b13444db5bc15121785be19b74599ae1067a9a20761c AS prometheus
