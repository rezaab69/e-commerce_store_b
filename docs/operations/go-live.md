# Go-live

How the platform opens to the public (P7-WP10): what has to be true first, how it opens by steps, how it is closed again when something goes wrong, and who watches. The list of what has to be true is the [go-live checklist](../delivery/02-implementation-checklist.md#go-live-checklist-m3); this document says how to get there and holds what only the owner of the platform can decide.

## 1. What people have to do

On the server every command is `sudo storebuilder …`; on a developer's machine `pnpm flags …` and `pnpm platform …` do the same.

Nothing in the repository can do these. Each needs a name, a date and evidence before the opening.

| What | Who | Evidence |
| --- | --- | --- |
| Order the servers for staging and production, the domains, the email relay; keep the copy of the backups with another provider | Owner | `storebuilder status` and `storebuilder check` on both; [staging](staging.md) |
| Import the GitHub ruleset of `.github/` again, with the images `platform-admin` and `web` and all four end-to-end jobs among the required checks | Owner | A pull request that waits for them |
| Lawyer: terms, privacy policy, data-processing agreement, retention periods, reminders of abandoned checkouts, the role under PCI DSS | Counsel | The texts without "draft", with a new version |
| A tester from outside: penetration test of the API, the storefront, the admin and the console | Tester | The report, without open critical or high findings |
| Accessibility audit by people who use assistive technology | Auditor | The report; [the statement](../compliance/accessibility-statement.md) |
| A native speaker reads the Persian of the admin, the themes, the emails, the site and the help center | Translator | A pull request; [translation](../engineering/05-translation.md) |
| Prices, trial length and limits of the plans: today's are placeholders | Owner | `sudo storebuilder platform plans publish` |
| Gateway accounts in live mode, of the platform and of the first merchants | Owner, merchants | A real order, paid and refunded |
| Names: hosting and email providers in the [list of sub-processors](../compliance/sub-processors.md), who has [access](../compliance/access-review.md), who reads the security and support mailboxes, who is on call | Owner | The documents without gaps |
| The stores' domain on the Public Suffix List | Owner | The merged request; it takes weeks |
| Status page with a provider outside the platform's servers; its address in `STATUS_URL` | Owner | A test entry |

## 2. Drills before the opening

Each is done once on staging, and its result written into the table with the date and who did it.

| Drill | How | Passed when | Result |
| --- | --- | --- | --- |
| Restore | `sudo storebuilder restore`, then with `--activate` ([restore](staging.md#restore)) | At most 5 minutes lost, back within an hour | — |
| The server is lost | A new server from the copy alone | Back within an hour, with uploads and credentials | — |
| Roll back | Deploy, then `sudo storebuilder rollback` | No failed request | — |
| Each dependency stopped | `docker stop` of Valkey, search, storage, worker, one after the other ([dependencies](dependencies.md)) | What system architecture §15 says, and everything back by itself | — |
| Load | `pnpm load:checkout`, `load:noisy`, `load:soak`, `load:storefront` against the server ([load baselines](load-baseline.md)) | Every threshold | — |
| Incident | One person sets a fault, another finds it from the alert and the runbook | An entry on the status page within 15 minutes; a review | — |
| Secret | `sudo storebuilder platform secrets rotate` with a new key ([leaked credential](incidents.md#leaked-credential)) | Payments go on | — |

## 3. Opening by steps

Sign-up is by invitation until the last step. The flag `sign_up_by_invitation` decides it: while it is on, only an invited address makes an account, and everybody else leaves theirs on the waiting list. Whom a merchant invites to a store is let in too, for as long as that invitation is open.

| Step | Who | How | At least |
| --- | --- | --- | --- |
| 0. Closed | The platform's own people | `sudo storebuilder flags set sign_up_by_invitation --on --everyone --description "Sign-up by invitation until the opening"`; own addresses with **Waitlist → Invite an address** in the console | Until the drills of section 2 are passed |
| 1. First merchants | 10, known by name | Invite each address; somebody of ours helps with the setup and writes down what stopped them | 2 weeks |
| 2. Beta | 50, then 200 | **Waitlist → Invite the next** | 30 days, over which the service levels are measured |
| 3. Wider | 500 at a time | The same, at most once a day | 1 week |
| 4. Open | Everybody | `sudo storebuilder flags set sign_up_by_invitation --off`; the site says it is open | — |

Before each step look at how much room is left: the disk, the memory and the connections in "Overview", against what one store uses in the capacity report of the [load baselines](load-baseline.md).

To go back a step, turn the flag on again. Nobody who has an account loses it.

Go on to the next step only when, for the whole of the step before: every service level was met, no order was lost or sold twice, no critical or high defect is open, and support answered within a working day.

## 4. Kill switches

What to switch off when something goes wrong, from the smallest to the largest. The first four follow within seconds; the rest need a restart on the server.

| What goes wrong | Switch | What stays |
| --- | --- | --- |
| Too many sign-ups, or false ones | `sudo storebuilder flags set sign_up_by_invitation --on` | Every account and store; people join the waiting list |
| One store harms others or its shoppers | Console → the store → **Suspend**, or `sudo storebuilder platform stores set-status` ([platform CLI](platform-cli.md)) | Its data; it opens again the same way |
| A feature behind a flag | `sudo storebuilder flags set <key> --off`, or Console → **Feature flags** | Everything that is not behind the flag |
| A plan has a wrong price or limit | `sudo storebuilder platform plans set-visibility`, then publish a new version | Subscriptions, on the version that they have |
| The platform charges merchants wrongly | Take `BILLING_ZARINPAL_MERCHANT_ID` out of `site.env`, then `sudo storebuilder restart` | Stores go on selling. Nobody can pay the platform, so no invoice is made, nobody is reminded and nothing is suspended until it is back |
| Emails, renewals or refunds repeat or are wrong | `docker stop` of the worker | Shops and checkout. Work waits in the queues and the outbox: nothing is lost, but orders are confirmed late |
| The release itself | `sudo storebuilder rollback` ([staging](staging.md)) | The data: migrations only add |

There is no switch that stops the checkout of every store at once. A provider that is away is told to the shopper, and what was paid is found again ([payment anomalies](payment-anomalies.md)).

## 5. The first weeks

**72 hours:** somebody watches at every hour, with this list each time: the alerts; "Service levels" and "Overview" in Grafana; payments without an order; failed emails; the abuse queue; the support mailbox; sign-ups and first orders in the console's funnel.

**Two weeks:** the same list once a day, with a line about each in the log of the launch.

**After it:** a review within a month. What was promised, what happened, what surprised; what changes in the plan of phases 8 and 9. It is written into the [roadmap](../delivery/01-roadmap.md).
