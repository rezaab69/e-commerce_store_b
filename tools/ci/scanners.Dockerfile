# The scanners and test tools of the pipeline, one stage each, pinned by digest. Nothing builds this file:
# tools/ci/src/scanners.ts reads the image of each stage, and Dependabot's Docker updater proposes
# new versions here like for any other image (.github/dependabot.yml).

# Secret scanning of the Git history (pnpm security:secrets).
FROM zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f AS gitleaks

# Static analysis of the code (pnpm security:code).
FROM semgrep/semgrep:1.185.0@sha256:67518c174185a2043fdbed16c70631b79209499b3671178e7194379b48295a0d AS semgrep

# The workflows: actionlint for correctness, zizmor for security (pnpm security:workflows).
FROM rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667 AS actionlint
FROM ghcr.io/zizmorcore/zizmor:1.32.0@sha256:3014cc8f68f663935f69b3c3e0e41f5ce102b268d97db13db0f62208747f860d AS zizmor

# Breaking changes between OpenAPI documents (pnpm api:diff).
FROM tufin/oasdiff:v1.38.0@sha256:d8e4cfbd36234af05c0d48f679005bace2a0253a93e5064158b720bf24ec4bd6 AS oasdiff

# Lab performance budgets of store pages: Lighthouse CI with Chrome (pnpm --filter @sb/e2e
# test:quality, P3.10.1).
FROM patrickhulce/lhci-client:0.18.0@sha256:97ef89fffdf610a7ab45989f785ca30821baf64415a3d9dfe8291e3e044f4fd8 AS lighthouse

# Load tests of the storefront (pnpm load:storefront, P3.10.4).
FROM grafana/k6:1.8.3@sha256:2cd9cd09e4119340a122aaf06f30cf3009c19db23b87954909fba0d3eda58e08 AS k6

# The alert rules and their tests: promtool (pnpm alerts:check, P4.12.4).
FROM prom/prometheus:v3.9.1@sha256:1f0f50f06acaceb0f5670d2c8a658a599affe7b0d8e78b898c1035653849a702 AS prometheus
