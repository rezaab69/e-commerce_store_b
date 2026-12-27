# Service levels

What the platform promises itself, how it is measured, and what to do when an alert says that a promise is at risk (P7-WP7; [infrastructure §9](../architecture/08-infrastructure-and-operations.md)). The rules are in `infra/alerts/slo.yaml`; the dashboard "Service levels" in Grafana shows the same numbers.

## What is measured

| Objective | Counted | Target of a month | Errors it may have in 30 days |
| --- | --- | --- | --- |
| Storefront | Every page and request of the storefront's process | 99.95% | 21.6 minutes of failing altogether |
| Checkout | The Storefront API's cart, checkout and order routes | 99.95% | 21.6 minutes |
| Admin and APIs | Every other route of the API | 99.9% | 43.2 minutes |

A request failed when it was answered with a 5xx. What a shopper or merchant did wrong (4xx) is no failure of ours. A request that no process ever saw is not in these numbers: `ServiceDown` and `RequestsFail`, measured at the edge, are for that.

**The error budget** is what a month may have of failures. `ErrorBudgetBurnsFast` fires when an hour used 2% of it, `ErrorBudgetBurnsSteadily` when six hours used 5%: both page. `ErrorBudgetBurnsSlowly` opens a ticket when three days went faster than the month allows.

**When a budget is used up**, nothing is released but what makes the service more reliable, until 30 days are within the objective again. Whoever answers for the platform may make an exception, and writes down why.

## The error budget burns

1. **Is it one thing?** In Grafana, "Service levels" → "Failing routes": one route, or all of them.
2. **All routes of a service:** a release or a dependency. Did a deployment end just before? `sudo storebuilder rollback`, then look for the cause. Otherwise `sudo storebuilder status`, then [something does not answer](staging.md#something-does-not-answer).
3. **One route:** the error tracker, or `sudo storebuilder logs api`, by the route. If a feature flag guards it, switch it off: `pnpm flags set <key> --off`.
4. **The checkout:** look at [payment anomalies](payment-anomalies.md) too. Payments that were taken still become orders by themselves once it works again.
5. When a page took more than a few minutes to end, it is an [incident](incidents.md#how-an-incident-is-handled), with an entry on the status page and a review.

## Answers are slow

1. **Is the machine full?** "Overview" → processor, memory, disk. A full one makes everything slow; the longest queries come next.
2. **Which queries?** `sudo storebuilder slow-queries` lists where the database's time goes. One that was not there before a release belongs to it.
3. **Which route?** "Service levels" → "Slowest routes". A trace of it in Jaeger shows where the time goes.
4. **One store?** The logs name the store of every request. A store in the middle of a sale is normal; one that is asked by a program is a [flood](incidents.md#a-flood-of-requests).

## Events wait

An event is something that happened in a store: an order was paid, a product changed. The worker's relay hands them on; while it does not, no email goes out, the search does not follow, and pages stay as they were.

1. `sudo storebuilder logs worker`: is it running, and what does it say of the outbox?
2. The relay stops when it cannot reach the database or Valkey, and goes on by itself. Is one of them down?
3. It works, and the number still grows: `sudo storebuilder events status` shows what waits. Jobs that block the others are in [jobs wait](staging.md#jobs-wait).

Nothing is lost: events are kept in the database until they were handed on, each at least once.
