<!-- markdownlint-disable-file MD041 -->

## What and why

<!-- One purpose per pull request. What changes, and why. -->

Checklist items: <!-- for example P2.3.1, P2.3.2 -->

## How it was verified

<!-- The commands run and what they showed; the work package's Verify step if this completes one. -->

## Screenshots

<!-- For UI changes: desktop and mobile, and right to left. Delete this section otherwise. -->

## Security

From [engineering standards §11](../docs/engineering/01-engineering-standards.md#11-security-rules-in-code) and [security and compliance §15](../docs/architecture/07-security-and-compliance.md#15-secure-development-lifecycle). Tick what this change touches and keeps; strike through what it does not touch.

- [ ] Input from clients, providers and merchants is validated at the boundary
- [ ] SQL is parameterized; sort and filter fields come from an allow-list
- [ ] Data-plane access runs inside a tenant context; nothing works around it
- [ ] Rich text is sanitized on write and rendered only through the audited component
- [ ] Requests to user-supplied addresses go through the hardened fetcher
- [ ] Secrets come only from configuration, never from code, logs, error messages or client bundles
- [ ] Authentication, authorization, payments, row-level security and migrations have a code owner's review

## Definition of Done

From [engineering standards §9](../docs/engineering/01-engineering-standards.md#9-definition-of-ready-and-definition-of-done). Tick what applies; strike through what does not, with a reason.

- [ ] The behavior is implemented and the work package's **Verify** steps pass
- [ ] Tests are written at the right levels and pass; coverage thresholds hold
- [ ] Lint, type check, module-boundary and migration checks pass
- [ ] Tenant endpoints are covered by the isolation suite; permissions are declared
- [ ] Contracts and generated OpenAPI are up to date
- [ ] New UI is keyboard-accessible, passes the automated accessibility check, uses externalized strings, and is correct in right-to-left
- [ ] New code paths emit logs, metrics and traces that would explain a failure
- [ ] Security implications were considered against the [threat model](../docs/architecture/07-security-and-compliance.md#4-threat-model)
- [ ] Documentation is updated in the same change: specifications if behavior differs, an ADR if a decision changed, the checklist ticked
- [ ] Nothing unfinished is reachable by users without a flag
- [ ] A new dependency is justified here: need, maintenance, license, size ([tech stack §5](../docs/architecture/02-tech-stack.md#5-version-and-upgrade-policy))
