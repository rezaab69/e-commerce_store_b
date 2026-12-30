# Data map

What personal data the platform keeps, whose it is, why, for how long, and what ends it (P7.6.5; [security §8 to §10](../architecture/07-security-and-compliance.md)). Every column that is tagged `pii` in the database is listed here, and nothing else is: `apps/api/src/personal-data.int.test.ts` compares the two, so a new column cannot be added without a decision about it.

**Roles.** For the data of shoppers the merchant is the controller and the platform its processor. For the data of merchants and their staff the platform is the controller. The legal bases below are the platform's own reading and need legal advice for each launch market.

## 1. Shoppers

*Erased* means by `POST …/customers/{customerId}/actions/erase` (P7.6.1). All of it also goes with the store, 30 days after it closed, except orders and payments ([security §9](../architecture/07-security-and-compliance.md)).

| Data | Columns | Why | Kept | On erasure |
| --- | --- | --- | --- | --- |
| Customers | `tenant.customers.email`, `tenant.customers.phone`, `tenant.customers.first_name`, `tenant.customers.last_name`, `tenant.customers.note`, `tenant.customers.tags` | The contract; marketing by consent | Until erased | Emptied; the row stays for its orders |
| Addresses of customers | `tenant.customer_addresses.first_name`, `tenant.customer_addresses.last_name`, `tenant.customer_addresses.company`, `tenant.customer_addresses.address1`, `tenant.customer_addresses.address2`, `tenant.customer_addresses.city`, `tenant.customer_addresses.region_code`, `tenant.customer_addresses.postal_code`, `tenant.customer_addresses.country_code`, `tenant.customer_addresses.phone` | The contract | Until erased | Deleted |
| Timelines of customers | `tenant.customer_events.message` | The merchant's records | Until erased | Deleted |
| Sign-ins | `tenant.customer_auth_codes.email`, `tenant.customer_sessions.ip`, `tenant.customer_sessions.user_agent` | Security | 1 day after they end | Deleted |
| Carts | `tenant.carts.email`, `tenant.carts.phone`, `tenant.carts.shipping_address`, `tenant.carts.billing_address`, `tenant.carts.checkout_snapshot`, `tenant.carts.note`, `tenant.carts.attributes`, `tenant.cart_lines.properties` | The contract; reminders by consent | 30 days, or 90 with an email | Deleted; emptied when it became an order |
| Orders | `tenant.orders.email`, `tenant.orders.phone`, `tenant.orders.shipping_address`, `tenant.orders.billing_address`, `tenant.orders.note`, `tenant.orders.attributes`, `tenant.order_lines.properties`, `tenant.order_events.message`, `tenant.refunds.note`, `tenant.fulfillments.tracking_number`, `tenant.fulfillments.tracking_url` | The contract; tax and commercial law | The life of the store and 10 years | Emptied; the amounts, taxes and lines stay |
| Draft orders | `tenant.draft_orders.email`, `tenant.draft_orders.customer_name`, `tenant.draft_orders.message` | The contract | As their carts | Deleted; emptied when it became an order |
| Uses of discounts | `tenant.discount_redemptions.email` | Limits of a discount | As the order | Emptied |
| Contact messages | `tenant.form_submissions.email`, `tenant.form_submissions.payload` | To answer | 30 days | Deleted |
| Reviews | `tenant.reviews.author_name`, `tenant.reviews.title`, `tenant.reviews.body` | Consent, by writing one | Until erased or deleted by the merchant | Deleted |
| Custom fields | `tenant.metafield_values.value` | The merchant's records | Until erased | Those of the customer and the orders deleted |
| Email log | `tenant.email_messages.to_email`, `tenant.email_messages.subject`, `tenant.email_messages.error` | To know what was sent | 90 days | Deleted |
| Visits | `tenant.analytics_events.visitor_id` | Counting visits, without a cookie | 14 months; the pseudonym means nothing after 2 days | Cut from the orders, after which nobody can tell whose they were |

Not in a table: files of imports and exports, 7 days in object storage; answers kept for retries (`platform.idempotency_keys`), 24 hours, emptied by an erasure. Search holds products alone.

## 2. Merchants, their staff and the platform's staff

| Data | Columns | Why | Kept |
| --- | --- | --- | --- |
| Accounts | `platform.users.email`, `platform.users.name` | The contract | The life of the account |
| Sign-in with a provider | `platform.user_identities.email`, `platform.user_identities.subject` | The contract | The life of the account |
| Sessions | `platform.sessions.ip`, `platform.sessions.user_agent`, `platform.staff_sessions.ip`, `platform.staff_sessions.user_agent` | Security | 30 days after they end |
| Sign-ins | `platform.sign_ins.ip`, `platform.sign_ins.user_agent` | Security | 90 days |
| Invitations | `platform.invitations.email` | The contract | 90 days after they were accepted, revoked or expired |
| Waiting list | `platform.waitlist.email` | The person asked for it | 365 days after they asked, or were invited |
| Organizations | `platform.organizations.billing_email` | The contract | The life of the organization |
| Partners | `platform.partners.contact_email` | The contract; shown to the platform’s staff | The life of the organization |
| Billing | `platform.billing_details.legal_name`, `platform.billing_details.email`, `platform.billing_details.tax_id`, `platform.billing_details.address`, `platform.billing_invoices.buyer` | Tax law | 10 years |
| Acceptances of legal documents | `platform.legal_acceptances.ip`, `platform.legal_acceptances.user_agent` | To prove the agreement | The life of the account and 10 years |
| Audit logs | `platform.audit_logs.ip`, `platform.audit_logs.user_agent`, `tenant.audit_logs.ip`, `tenant.audit_logs.user_agent` | Security; accountability | 24 months |
| Reports of abuse | `platform.abuse_reports.reporter_email`, `platform.abuse_reports.details` | The law; safety of others | The life of the platform; a period needs legal advice |

An account is erased by hand on request, after its organizations are handed over or closed: there is no self-service for it yet.

## 3. Where it is

One PostgreSQL database with its backups (35 days, encrypted), object storage for files, Valkey for queues and visits under way, Meilisearch for products, the logs and traces without personal data (security §13). All of it runs on the platform's own servers. Who else receives any is in the [list of sub-processors](sub-processors.md).
