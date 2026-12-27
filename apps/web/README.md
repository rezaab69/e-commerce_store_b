# @sb/web

The platform's own site (P7-WP9): what the platform offers, its plans and themes, the help center and the legal pages, in English and Persian. Rendered on the server by Next.js; a page works without JavaScript, and sets no cookie.

| Command | Does |
| --- | --- |
| `pnpm dev` (root) or `pnpm --filter @sb/web dev` | Development server at `http://localhost:3001` |
| `pnpm --filter @sb/web build` · `start` | Production build; serves it on the same port |
| `pnpm --filter @sb/web test` | Unit tests |
| `pnpm --filter @sb/e2e theme-pictures` | Takes the pictures of the themes anew, from their demos |

## Layout

| Path | Holds |
| --- | --- |
| `src/app/[locale]/` | One folder per page. English is at `/`, Persian under `/fa`; `src/proxy.ts` puts the language into the route |
| `src/api.ts` | Plans and themes from the API's public routes, kept for five minutes. While the API is away a page says less, and works |
| `src/help/` | The help center: articles read from `content/help/<language>/<slug>.md`, their Markdown, the search |
| `src/messages/` | The site's own texts, not in `@sb/i18n`, which every app would carry along |
| `src/components/arrival.tsx` | Tells `/arrivals` that somebody came, once per tab: a number per day, nothing about who |

## An article of the help center

1. Name it in `HELP_ARTICLES` of `@sb/i18n/help`, which the admin links to by the same name.
2. Write `content/help/en/<slug>.md` and `content/help/fa/<slug>.md`. The first lines are its title and summary; the names of buttons and pages are the interface's own.
3. `pnpm --filter @sb/web test` says when a file is missing, or a link leads nowhere.

Settings: `.env.example`. How translations are made: [the translation workflow](../../docs/engineering/05-translation.md).
