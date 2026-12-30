# ADR-029: A listed app gets no more than what was reviewed

- **Status:** Proposed (accepted when the owner merges P8-WP5)
- **Date:** 2026-12-29
- **Relates to:** [ADR-027](0027-apps-are-oauth-clients-installed-per-store.md), [ADR-028](0028-partner-themes-are-reviewed-and-built-in.md), API-009, PLT-009

## Context

ADR-027 keeps a partner's app inside the partner's own organization "until it is listed", so that nobody can send merchants to an app that nobody has looked at. P8-WP5 opens the marketplace. An app is different from a theme here: a theme's source is reviewed and we run it, while an app is a program on the partner's own server, which can change a minute after we looked at it. A review of an app is therefore a review of a promise.

What we do control is what an app may do in a store, which addresses it is sent to, and whether it is shown at all.

## Decision

1. **A submission is a snapshot** of the listing's text and of what the app asks for: its permissions and event topics. The newest accepted submission of an app is its listing. There is no second copy that could differ from what was reviewed.
2. **A listed app may be installed in every store**, by the consent of ADR-027. In stores of other organizations it is given at most the permissions of its listing, whatever its definition says by then. The definition stays the partner's to change, so that they can try a new permission in their development stores.
3. **Another set of permissions, or another text, is another submission.** The listing before stays until the new one is accepted. An app keeps its name while it is listed or waits for its review, because the consent shows the name of the definition.
4. **A listing can be taken down** by the partner, and by the platform with a reason. Taking it down ends new installations. Stores that have the app keep it: it is theirs to remove. When the app itself is dangerous, the platform also stops it, which ends every token and delivery at once.
5. **Installing starts at the partner's address** in the listing, with the store in it. Only the app can begin the authorization, because only the app knows its `state` and code verifier. The merchant sees our consent screen in every case.
6. **A theme is listed** by being accepted and built in. The marketplace shows the theme catalog; there is no second list.

## Alternatives considered

- **Freezing the definition of a listed app.** Partners could not develop without a second app, with another client ID and secret.
- **Re-reviewing at intervals.** Costs a person's time for every app and still says nothing about the day after. Reports of merchants reach the abuse queue as for stores.
- **Showing apps without a review, marked as such.** Merchants click through such marks, and an app sees customers' data.

## Consequences

- The consent is the one place that has to know about listings, and it does by one question: what may this app get in this store.
- A partner may have an app that works in their development store and asks a merchant for less. The admin says so beside the listing.
- Paid listings stay open (P8.5.3): they need a decision about contracts, tax and pay-outs.

**Revisit when** a listed app causes an incident, or when partners ask for more than one listing for an app.
