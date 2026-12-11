# The scanners of the pipeline, one stage each, pinned by digest. Nothing builds this file:
# tools/ci/src/scanners.ts reads the image of each stage, and Dependabot's Docker updater proposes
# new versions here like for any other image (.github/dependabot.yml).

# Secret scanning of the Git history (pnpm security:secrets).
FROM zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f AS gitleaks

# Static analysis of the code (pnpm security:code).
FROM semgrep/semgrep:1.187.0@sha256:0c8dfa7aa1ca8c50233ec9110e8cd88d139dedd603d56507493f74c6f4b3e062 AS semgrep

# The workflows: actionlint for correctness, zizmor for security (pnpm security:workflows).
FROM rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667 AS actionlint
FROM ghcr.io/zizmorcore/zizmor:1.33.1@sha256:ecd3ffe6158de1322e05a044ed43749bee12b1dccb7e1a7859bc6ac4b2a1c516 AS zizmor

# Breaking changes between OpenAPI documents (pnpm api:diff).
FROM tufin/oasdiff:v1.41.0@sha256:cb7cd2acde680a724c9d08c27bc687c83628c02c5869ead033b857935fb4e9f4 AS oasdiff
