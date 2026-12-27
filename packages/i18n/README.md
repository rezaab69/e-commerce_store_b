# @sb/i18n

Message catalogs, formatters and locale utilities shared by the admin and the storefront ([engineering standards §7.3](../../docs/engineering/01-engineering-standards.md), NFR-I18N-01 to 03).

| Export | Does |
| --- | --- |
| `MESSAGES`, `Messages`, `SOURCE_LOCALE`, `SUPPORTED_LOCALES` | The ICU catalogs. `src/messages/en.json` is the source; a translation has exactly the same keys. Top-level namespaces: `admin`, `storefront`, `ui` |
| `createFormatters({ locale, timeZone })` | `money`, `number`, `date` and `dateTime` for one locale and time zone. `money` formats integer minor units exactly, through a decimal string, never a float |
| `textDirection(locale)` | `ltr` or `rtl`, from the locale's script (`az` is left-to-right, `az-Arab` right-to-left) |
| `canonicalLocale(tag)`, `languageName(locale, inLocale?)` | Validate a language tag; name a language |
| `supportedLocale(locale)` | The language of the catalogs for a locale: `fa` for `fa-IR`, English where there is none |
| `@sb/i18n/translations`: `differencesOf` | For tests: what a translation lacks, has too much, or says with other arguments |
| `@sb/i18n/help`: `HELP_ARTICLES` | The articles of the help center, which the admin links to and `apps/web` has |
| `@sb/i18n/legal` | The platform's legal documents, per language |
| `@sb/i18n/pseudo`: `pseudoLocalize`, `PSEUDO_LOCALES` | Catalogs generated from the source for `en-XA` (accented, bracketed, 40% longer) and `ar-XB` (each word right to left, in a right-to-left locale). Arguments, plurals, selects and tags keep working |

## Rules

- Every user-facing string is a message here; components never concatenate text. ESLint rejects literal text in JSX and in user-facing attributes (`createReactConfig` in `@sb/config`).
- Keys are camelCase and grouped by surface and screen: `admin.home.apiVersion`.
- Every message parses as ICU, and every plural or select has an `other` case; `catalog.test.ts` checks both.
- Money, numbers and dates are displayed only through `createFormatters`. Dates take an explicit time zone: the store's (NFR-I18N-03).
- The pseudo-locales are for development and tests only. The admin loads `@sb/i18n/pseudo` only in development builds, so the ICU parser is not shipped.

## Checks

`pnpm --filter @sb/i18n test` runs the tests with a 95% coverage floor, because money is displayed through these formatters.
