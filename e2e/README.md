# @sb/e2e

End-to-end tests across the admin, the API and the storefront ([testing strategy §6](../docs/engineering/02-testing-strategy.md)), with Playwright and axe. Each test runs on a desktop and a mobile viewport (Chromium), and the passkeys' also in Firefox and WebKit, in CI or with `ALL_BROWSERS=1` once `playwright install firefox webkit` has run; each screen gets an automated WCAG 2.2 AA check (`support/accessibility.ts`).

## Run

```bash
pnpm infra:up                                # the API needs the local services
pnpm --filter @sb/e2e install-browsers       # once: downloads Chromium for Playwright
pnpm test:e2e
```

The checkout's tests pay at a stand-in for Zarinpal's sandbox (`pnpm --filter @sb/api test-bank`, on port 4010), which Playwright starts too. An API that already runs must have been started with `ZARINPAL_SANDBOX_URL=http://127.0.0.1:4010`, and for the platform's own billing (`billing.spec.ts`) with `BILLING_ZARINPAL_MERCHANT_ID=1344b5d4-0048-11e8-94db-005056a205be` and `BILLING_ZARINPAL_MODE=test`.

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
| `account-security.spec.ts` (P7-WP5) | A second factor set up, asked for and replaced by a recovery code; the audit log says who did what. Axe on each screen |
| `console.spec.ts` (P7-WP4) | Journey J10: support signs in to the platform console, finds a store, visits it with a reason, is refused a change, and leaves; the merchant reads of it in the audit log. An administrator suspends a store and finds the entry. Axe on each screen. Staff are made by `pnpm platform`'s script, so the tests and the API must share a database |
| `storefront.spec.ts` | An unknown host gets the platform 404 for every path; the health route answers on any host; a store's missing pages answer 404 with its 404 page rendered on the server, read with JavaScript off (P3-WP10); no axe violations |
| `keyboard.spec.ts` (P3-WP10) | Keyboard only through the reference theme: the skip link first, the menu (the drawer on a phone) to the catalog, a collection and a product, a variant chosen with the arrow keys and reflected in the address, the cart button, and a search from the header; a visible focus indicator at every stop |
| `cart.spec.ts` (P4-WP2) | On a store's own pages: add from the product page into the drawer, reload, change and remove on the cart's page, with axe; eight additions at once from two tabs all counted; a changed price told until dismissed; a sold-out variant and a request from a sibling host refused; adding without JavaScript |
| `discounts.spec.ts` (P4-WP5) | A merchant creates a code for one product with a minimum; a shopper is refused another code and a small order, applies it, sees what it takes off, falls below the minimum, and removes it, with axe |
| `checkout.spec.ts` (P4-WP7) | Journey J4 on a store in Iran: a guest pays by card, with the bank's extra step, after a refusal by cash on delivery with a discount code, and buys the last unit before another shopper; three returns at once make one order; everything without JavaScript; Settings → Checkout decides what is asked. Axe on every step |
| `after-sale.spec.ts` (P4-WP9) | Journeys J5 and J6: an order sent in two parcels with tracking, which its shopper follows on the order's page; a unit refunded by hand; a paid order cancelled and refunded through the gateway's stand-in; exactly one email for each of these. Axe on every step |
| `notifications.spec.ts` (P4-WP10) | A merchant names the sender of the store's emails, previews one and sends it to themselves. Axe on the screen and the preview |
| `policies.spec.ts` (P4-WP11) | A merchant writes two policies from their templates; they appear in the footer, at their address, in the sitemap and under the checkout, where opening one keeps what was typed; the admin says that payments are in test mode. Axe on each screen |
| `theme.spec.ts` (P3-WP5) | Through the theme playground, every template of the reference theme, and every section with its presets in both style presets, with data and empty, left to right (`en`) and right to left (`ar-XB`); no axe violations. On a provisioned store, the product page picks variants, keeps the choice in the address, opens on it, and disables what is sold out or does not exist; the home, collection list and search pages pass axe |
| `seo.spec.ts` (P3-WP8) | On a store with a product that has an image and a collection, built through the Admin API: every page's title, description, canonical URL and Open Graph; their JSON-LD validated against schema.org 30.1 and Google's requirements by `@adobe/structured-data-validator` (`support/structured-data.ts`, the vocabulary kept in `fixtures/`); `robots.txt` and the sitemaps; the product image's placeholder color, measured by the worker through imgproxy, and its preload |

## Visual baselines

```bash
pnpm dev                                             # in another terminal; needs pnpm infra:up
pnpm --filter @sb/e2e test:visual                    # compares with e2e/visual/baselines/
pnpm --filter @sb/e2e test:visual -- --update-snapshots   # records them again after a deliberate change
```

`visual/theme.visual.ts` takes the reference theme's templates and sections from the playground, desktop and mobile, left to right and right to left, in both style presets. Screenshots differ between systems' fonts and renderers, so `visual/run.ts` runs Playwright in its container image of the same version (Docker), which reaches the development servers on the host. Review a changed baseline image before committing it.

The Visual regression workflow (`.github/workflows/visual.yml`) compares them on every merge to `main`. A difference there is either a defect to fix or a deliberate change whose baselines are reviewed and taken again.

## Quality budgets

```bash
pnpm --filter @sb/storefront build && pnpm --filter @sb/storefront start   # a production build; with the API running
pnpm --filter @sb/admin build && pnpm --filter @sb/admin preview --port 5173   # the same for the admin
pnpm test:quality
```

`playwright.quality.config.ts` creates one store with a catalog (`quality/store.setup.ts`), then checks, on a phone-sized browser against the production build:

- `quality/budgets.quality.ts`: every template's first-load JavaScript, gzip-compressed, within 170 KB (NFR-PERF-06), written to `.quality/budgets.json`;
- `quality/vitals.quality.ts`: a page view beacons its Core Web Vitals to the store's `/web-vitals`, which accepts them, and refuses what is not a measurement. It needs the storefront started with `WEB_VITALS_SAMPLE_RATE=1`;
- `quality/editor.quality.ts`: how soon the visual editor's preview shows a change (NFR-PERF-08), on a desktop screen: 40 letters typed, at most 150 ms each at the 95th percentile, and 40 changes the server renders, at most 800 ms, from the input to the painted frame. The timings are in `.quality/editor-timings.json`.

Then `quality/lighthouse.ts` runs Lighthouse CI (`quality/lighthouserc.json`) on the store's home, product and collection pages in the image of the `lighthouse` stage of `tools/ci/scanners.Dockerfile`, with the reports in `.quality/lighthouse/`. CI's Storefront quality budgets job runs all of it and keeps `.quality/` as an artifact.

`SB_E2E_API_URL`, `SB_E2E_ADMIN_URL` and `SB_E2E_STORES_PORT` (`support/env.ts`) point every suite at servers on other addresses, for a machine whose usual ports are taken. A storefront on another port needs the same one in `STORES_PORT`: its redirects and canonical URLs name it.

## Load baseline

`pnpm load:storefront [handle]` runs k6 (`load/storefront.k6.js`) against a production storefront; how to run it and the stored baselines are in [docs/operations/load-baseline.md](../docs/operations/load-baseline.md).
