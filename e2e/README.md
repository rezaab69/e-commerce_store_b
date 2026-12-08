# @sb/e2e

End-to-end tests across the admin, the API and the storefront ([testing strategy §6](../docs/engineering/02-testing-strategy.md)), with Playwright and axe. Each test runs on a desktop and a mobile viewport (Chromium); each screen gets an automated WCAG 2.2 AA check (`support/accessibility.ts`).

## Run

```bash
pnpm infra:up                                # the API needs the local services
pnpm --filter @sb/e2e install-browsers       # once: downloads Chromium for Playwright
pnpm test:e2e
```

Playwright starts the API, the admin and the storefront in development mode, or reuses them when `pnpm dev` already runs them (not in CI). On Linux, Chromium needs its system libraries once: `pnpm --filter @sb/e2e exec playwright install-deps chromium` (it installs packages with the system's package manager). The journeys read the account emails from Mailpit (`support/mail.ts`). Failures keep a trace and a screenshot in `e2e/test-results/`; the right-to-left test also saves a full-page screenshot there for review.

## Rules

- Selectors are roles and accessible names (`getByRole`), never CSS classes or timing-based waits (testing strategy §6).
- No retries: a test that fails without a defect is quarantined and fixed (testing strategy §9).
- Absolute addresses come from `support/urls.ts`; stores are reached at `http://<handle>.stores.localhost:3000`.

## Tests

| Test | Proves |
| --- | --- |
| `admin.spec.ts` | A visitor is sent to sign in and back; unknown addresses are not found; sign-in lays out right to left in `ar-XB` and sign-up holds 40% longer text in `en-XA`; no axe violations |
| `journeys.spec.ts` (P1-WP8) | J1: sign up, verify the email through Mailpit, create a store, reach the admin home; the shell right to left. J7: the same owner invites an Analyst, who accepts with a new account and sees Home and the general settings but not the staff, whose address shows no access. Axe on every screen. Serial, sharing the owner, so that sign-ins stay within the Auth API's 5 a minute per IP: wait a minute before running it again. Marked slow (90 s a test) |
| `storefront.spec.ts` | An unknown host gets the platform 404 for every path; the health route answers on any host; no axe violations |
