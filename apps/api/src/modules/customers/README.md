# Customers

A store's customers, their addresses, and shoppers' accounts (P4-WP3; CUS-001 to CUS-003, IDN-013, SFR-009). Data model §5; security §5.2; API design §10.2 and §10.3.

- **One customer per email and store.** The same email in two stores is two unrelated customers. A guest becomes `registered` with the first sign-in and keeps the details staff or an order recorded; a `disabled` customer cannot sign in, and is a guest again once enabled.
- **Consent** to marketing is recorded with its time and source each time the answer changes, and at no other time.
- **Sign-in** is a six-digit code by email: ten minutes, five attempts, one use, and only the newest of an email. The API writes a request without a code and queues its identifier; the worker makes the code when the notifications module sends it (`SignInCodes`) and keeps an HMAC of it, so the code is in neither PostgreSQL nor Valkey. The answer never tells whether the store knows the email, and every refusal of a code is the same `invalid_code`.
- **A refusal commits.** `SignInUseCases.verify` answers a refused code as a value, and the controller turns it into a problem only after the unit of work has committed; thrown inside, the count of the attempt would be rolled back.
- **Limits**: 5 codes per email and 20 per address, 30 attempts per address, each per 15 minutes, as token buckets. The storefront server names the shopper's address in `X-Shopper-IP`, believed only beside its service token.
- **Sessions** live 30 days, on the store that issued them. Other modules ask `ShopperSessions.customerOf(token)`, in their open unit of work; the cart does, to merge carts at sign-in.
- **Nightly** at 05:10 UTC the worker deletes each store's codes and sessions a day past their end.
