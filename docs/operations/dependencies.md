# When a dependency fails

What to do when something the platform needs is gone: the database, Valkey, the search engine, the storage, certificates (P7-WP7). What shoppers and merchants notice meanwhile is in [system architecture §15](../architecture/01-system-architecture.md); the tests are `dependency-faults.int.test.ts` and `payment-faults.int.test.ts` of the API. Payment providers: [payment anomalies](payment-anomalies.md). The email relay: [email delivery](email-delivery.md).

Commands are for the server of [staging](staging.md), and the same on production.

## The database is gone

**What is seen:** `ServiceDown` for `api`; every page that is not cached says that the store cannot be reached. Processes connect again by themselves; none has to be restarted.

1. `sudo storebuilder status`. Only stopped? `sudo storebuilder logs postgres` says why; a full disk is the usual reason ([the disk fills up](staging.md#the-disk-fills-up)).
2. **The data is damaged, or somebody deleted it:** restore to the last good minute, [restore](staging.md#restore). At most five minutes of changes are missing (RPO); it has to be done within an hour (RTO).
3. **The server is gone:** a new one from the copy at `BACKUP_COPY_TO`: [the server is lost](staging.md#restore), then the DNS records.
4. After a restore: the providers may know of payments that the database does not. The worker asks them by itself; look at [payments without an order](payment-anomalies.md#a-payment-without-an-order) an hour later. The search follows with `sudo storebuilder platform search reindex --all`.

There is one database server and no standby, so a failure of the machine means a restore, not a promotion. A standby is a decision about cost, listed in [go-live](go-live.md).

## Valkey is gone

**What is seen:** nothing for shoppers. Emails, search and published changes are late: `EventsWait`, then `ServiceDown`.

1. `sudo storebuilder logs valkey`. Once it is back with its data, everything goes on by itself.
2. **Its data is lost:** events that had been handed to it and not yet handled are lost with it. The database still has them:

   ```sh
   sudo storebuilder events republish 2     # what happened in the last two hours
   sudo storebuilder events status
   sudo storebuilder events retry --all     # deliveries that gave up waiting for a lost one
   ```

   What had been handled is recorded, and is not done again. Choose the hours generously. Jobs that are not events, such as an import that was running, are started again by their nightly checks or by the merchant.
3. Rate limits and the shared cache start empty: the first minutes are slower.

## The search engine is gone

**What is seen:** the search page says that search does not work now; collections and pages go on, from the database, without some filters. Nothing is lost: the index is made from the database. Back again, or lost: [the search index falls behind](staging.md#the-search-index-falls-behind).

## The storage is gone

**What is seen:** pictures that are not cached are missing; uploads and imports fail with a message. Orders go on. `sudo storebuilder logs storage` says why. When its data is lost, the uploads come back from last night's copy: step 4 of [the server is lost](staging.md#restore).

## A certificate or a custom domain fails

1. **One store's domain:** Online store → Domains in its admin (or a [visit](platform-cli.md) with a reason) says which DNS record is wrong. The edge asks for a certificate at the first visit once the record is right; the issuer limits failed attempts to a few an hour, so correct the record first, then wait.
2. **Every domain:** `sudo storebuilder logs edge`, for the issuer's answer. Is port 80 or 443 closed, or does a CAA record forbid the issuer? Certificates are renewed a month before they end, so there is time.
3. **Many new stores at once:** every store address has a certificate of its own, and the issuer gives a limited number for one registered domain each week, except for domains on the Public Suffix List. Stores that wait are served as soon as it gives more.
