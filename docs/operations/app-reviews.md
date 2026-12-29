# Reviewing apps for the marketplace

How an app that a partner sent gets into the marketplace, and out of it ([ADR-029](../adr/0029-listed-apps-are-limited-to-what-was-reviewed.md)). **Role:** Trust & safety, or admin. Themes have their own runbook: [partner themes](partner-themes.md).

An app runs on its maker's server, so we review what it says and asks for, not what it does. The review limits it all the same: a store of others gives a listed app no permission that was not in the submission we accepted.

## Review one

1. Open **App reviews** in the console and choose **Take it**, so that nobody else starts on it.
2. Read the questions on the page. For each permission and event, the text has to say what the app needs it for. **Not in the listing now** marks what is new since the listing merchants see.
3. Open the install address yourself, with a store of your own (`?store_id=…`). It has to lead to our page **Install an app**. Do not enter anything else on the partner's site.
4. Read the privacy policy when the app asks for customers or orders.
5. Choose **Decide**. The note goes to the partner by email, to the contact address of their profile, so write what to change and where. An accepted app is listed at once, in place of its earlier listing.

A partner who changes the text or the permissions sends the app again. The listing before stays until the new one is accepted.

## Take one down

Open the app under **App reviews → Listed** and choose **Take it down**, with a reason for the partner.

- **Stores that have it keep it** ends new installations only. Use it for a listing that is wrong or a page that is gone.
- **Stop it in every store now** deletes the app: its tokens stop at the next request and it hears of no more events. It cannot be undone, and the merchants who use the app notice at once. Use it when the app misuses data, and follow the [incident runbook](incidents.md) as well.

Both are in the platform's audit log and in that of the partner's organization.

## When the partner heard nothing

The email is a job of the `email` queue (`email.review_decision`). `pnpm events dead-letters` lists it when it failed. The partner also reads the decision under **Settings → Apps → Develop apps**.
