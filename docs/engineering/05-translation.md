# Translation workflow

How the platform's texts get into another language, and stay right (P7.9.4; NFR-I18N-01 to 03). English is the source. Persian is the first translation (decision D1).

## Where the texts are

| Texts | Files | Checked by |
| --- | --- | --- |
| Admin, storefront pages, emails, policy templates, sample data | `packages/i18n/src/messages/<language>.json` | `packages/i18n` |
| The platform's legal documents | `packages/i18n/src/legal/<language>.json` | `packages/i18n` |
| Documents as PDFs | `packages/i18n/src/documents/<language>.json` | `packages/i18n` |
| Each theme's own texts | `themes/<theme>/locales/<language>.json` | the theme's tests |
| The platform's site | `apps/web/src/messages/<language>.json` | `apps/web` |
| The help center | `apps/web/content/help/<language>/<slug>.md` | `apps/web` |

The platform console is in English only.

## When an English text changes

1. Change it in the English file, in the same way as always.
2. Change its translation in the same pull request. `pnpm test` fails while a key is missing or left over, or has other arguments than the English one. It cannot see that a meaning changed.
3. `pnpm i18n:changed [ref]` lists the texts whose English is not what it was at `ref` (by default `origin/main`) while the translation stayed as it was. A pull request that changes texts says in its description why each of those needs no change.
4. Whoever writes a translation that they cannot check says so in the pull request. The next review by a native speaker starts from there.

## How to write one

- **Arguments keep their names**: `{count}`, `{name}`. Where the language has no plural after a number, `{count} کالا` may stand for a whole `plural`.
- **Names of buttons and pages** in the help center are those of the catalog, letter by letter.
- **No direction marks** in a text. The layout sets the direction; a value of the other direction is isolated where it is shown.
- **Digits** come from the formatters (`createFormatters`), never from the text.

### Terms in Persian

| English | Persian | English | Persian |
| --- | --- | --- | --- |
| store | فروشگاه | product | محصول |
| variant | گونه | collection | مجموعه |
| order | سفارش | fulfillment | ارسال |
| checkout | تسویه‌حساب | refund | بازپرداخت |
| discount | تخفیف | theme | پوسته |
| admin | بخش مدیریت | plan | طرح |

## Another language

1. Add it to `SUPPORTED_LOCALES` of `packages/i18n/src/catalog.ts` and to `MESSAGES` of `messages.ts` beside it (apart, so that browsers load a translation only when it is asked for), and to every folder of the table above. The type checker and the tests name what is missing.
2. The admin fetches it when it is chosen (`apps/admin/src/i18n/locales.ts`), so its first load does not grow.
3. Add it to `locale` of `updateMyPreferences`, to `LOCALES` of `apps/web/src/locales.ts`, and to the announcements' texts.
4. Raise the minor version of every theme.
5. Have a native speaker read the checkout, the emails and the sign-up first, then the rest.
