# @sb/platform-admin

The platform console (P7-WP4): the back office of the platform's own staff. A static single-page app like the [admin](../admin/README.md), with the same tools, on an origin of its own. Who may do what, and how a visit to a store works: [security §13](../../docs/architecture/07-security-and-compliance.md#13-platform-staff-access). Everyday tasks: [the runbook](../../docs/operations/platform-cli.md#the-platform-console).

| Command | Does |
| --- | --- |
| `pnpm dev` (root) or `pnpm --filter @sb/platform-admin dev` | Development server at `http://localhost:5174` |
| `pnpm --filter @sb/platform-admin build` · `preview` | Static build in `dist/`; serves it at `http://localhost:4174` |
| `pnpm --filter @sb/platform-admin test` | Component tests in jsdom against a fake API |

To sign in locally: make an account in the admin, set up an authenticator app under Account security, then `pnpm platform staff grant <email> admin`.

## Layout

| Path | Holds |
| --- | --- |
| `src/routes/` | One file per page; `_console/` needs a session. `src/routeTree.gen.ts` is generated, never edited |
| `src/api.ts` | The typed client over the Platform API's contracts, and the query options |
| `src/session.ts` | Who is signed in, and `mayCall`, which reads a route contract's `staff` to decide what to show. The API decides what is allowed |
| `src/components/action-dialog.tsx` | The dialog of every change: its fields, and the reason, which is always asked for |
| `src/messages/en.json` | The texts. The console is in English only, so they are not in `@sb/i18n` |
| `Dockerfile`, `Caddyfile` | The image: static files, `/api` forwarded to the API |

## Rules

- Nothing is loaded before it is asked for (`defaultPreload: false`): every read is an entry of the audit log.
- A new action is a route contract with `staff` and `audit`, an entry in the console's integration test, and a dialog with a reason.
