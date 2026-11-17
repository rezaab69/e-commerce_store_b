# @sb/e2e

End-to-end tests across the admin, the API and the storefront ([testing strategy §6](../docs/engineering/02-testing-strategy.md)), with Playwright and axe. Each test runs on a desktop and a mobile viewport (Chromium); each screen gets an automated WCAG 2.2 AA check (`support/accessibility.ts`).

## Run

```bash
pnpm infra:up                                # the API needs the local services
pnpm --filter @sb/e2e install-browsers       # once: downloads Chromium for Playwright
pnpm test:e2e
```

Playwright starts the API, the admin and the storefront in development mode, or reuses them when `pnpm dev` already runs them (not in CI). Failures keep a trace and a screenshot in `e2e/test-results/`; the right-to-left test also saves a full-page screenshot there for review.

## Rules

- Selectors are roles and accessible names (`getByRole`), never CSS classes or timing-based waits (testing strategy §6).
- No retries: a test that fails without a defect is quarantined and fixed (testing strategy §9).
- Absolute addresses come from `support/urls.ts`; stores are reached at `http://<handle>.stores.localhost:3000`.

## Smoke set (P0-WP5)

| Test | Proves |
| --- | --- |
| `admin.spec.ts` | The admin shows the API's version through the typed client; it lays out right to left in the `ar-XB` pseudo-locale and holds 40% longer text in `en-XA`; no axe violations |
| `storefront.spec.ts` | An unknown host gets the platform 404 for every path; the health route answers on any host; no axe violations |
