# Runbook — Staging server

> **Status:** Baseline v1.0 · **Date:** 2026-12-24 · **Related:** [ADR-023](../adr/0023-staging-on-one-linux-server.md) · [Infrastructure §4–7, §10](../architecture/08-infrastructure-and-operations.md) · [Delivery pipeline §8](../engineering/03-delivery-pipeline.md#8-deployment-to-staging) · [Platform operations CLI](platform-cli.md)

How to set up the staging server, deploy, roll back, migrate, restore, and what to do when an alert fires. Everything runs from one command on the server, `sudo storebuilder`; without arguments it lists what it can do. Its code is in `infra/staging/`.

| On the server | What it is |
| --- | --- |
| `/opt/storebuilder/config/site.env` | The settings a person decides: domains, alert mailbox |
| `/opt/storebuilder/config/secrets.env` | Passwords and keys, made by the first deployment. **Never edit or delete it** without reading [Leaked secret](#leaked-secret) |
| `/opt/storebuilder/releases/<commit>` | The scripts and settings of each release; the last three are kept |
| `/opt/storebuilder/backups` | The database, every change to it, the uploads and the settings |
| `/opt/storebuilder/state` | What is live, what was before, and the history of deployments |

## Set up a server

Once per server, about half an hour of a person's time.

1. **Order the server.** Ubuntu 24.04 or Debian 13, 4 processors, 8 GB of memory, 80 GB of disk, a public IPv4 address, nothing else on it, and root access by SSH key.
2. **Point the domains to it.** Two different registered domains (or a name under each); no store may share a domain with the admin.

   | Record | Name | Value |
   | --- | --- | --- |
   | A (and AAAA, with IPv6) | `<PLATFORM_DOMAIN>` | the server's address |
   | A | `admin.<PLATFORM_DOMAIN>` | the same |
   | A | `api.<PLATFORM_DOMAIN>` | the same |
   | A | `console.<PLATFORM_DOMAIN>` | the same |
   | A | `<STORES_DOMAIN>` | the same |
   | A | `*.<STORES_DOMAIN>` | the same |

   With a CAA record on either domain, allow `letsencrypt.org`.
3. **Make the deploy key**, on your own machine, for the pipeline alone:

   ```bash
   ssh-keygen -t ed25519 -N '' -C staging-deploy -f staging-deploy
   ```

4. **Prepare the server**, from a checkout of the repository. The last lines it prints are the server's own key, for step 6.

   ```bash
   tar -cz infra/staging | ssh root@<server> 'tar -xz -C /root'
   ssh root@<server> "/root/infra/staging/provision.sh --deploy-key '$(cat staging-deploy.pub)'"
   ```

5. **Fill in the settings** on the server: `nano /opt/storebuilder/config/site.env`. `PLATFORM_DOMAIN`, `STORES_DOMAIN`, `IMAGE` and `ACME_EMAIL` are needed; the rest is optional. Merchants' own domains lead to `STORES_DOMAIN` ([infrastructure §5](../architecture/08-infrastructure-and-operations.md#5-domains-dns-and-tls)); `DOMAINS_TARGET` and `DOMAINS_BLOCKED` are settings of the API for another target and for domains nobody may connect.
6. **Tell GitHub**, in the repository's **Settings → Environments → New environment** `staging`, limited to the branch `main`:

   | Kind | Name | Value |
   | --- | --- | --- |
   | Environment secret | `STAGING_DEPLOY_KEY` | The content of the file `staging-deploy`; delete the file afterwards |
   | **Repository** variable (Settings → Secrets and variables → Actions) | `STAGING_HOST` | The server's name or address |
   | Repository variable | `STAGING_HOST_KEY` | The line the server printed, `ssh-ed25519 AAAA…` |
   | Repository variable | `STAGING_URL` | `https://admin.<PLATFORM_DOMAIN>`; optional, a link on GitHub |

7. **Deploy**: run the workflow **Staging** by hand once (**Actions → Staging → Run workflow**). From then on every merge to `main` deploys.
8. **Make the first member of staff**, for the platform console at `https://console.<PLATFORM_DOMAIN>`: they sign up in the admin and set up an authenticator app, then `sudo storebuilder platform staff grant <email> admin` ([runbook](platform-cli.md#the-platform-console)).
9. **Make the first backup**: `sudo storebuilder backup`. Until there is one, an alert says so.
10. **Copy `secrets.env` to a safe place off the server**, such as a password manager. Without `CREDENTIAL_KEYS` the payment credentials in the database can never be read again.

## Look around

Nothing of this is open to the internet. Open a tunnel, then the addresses in a browser:

```bash
ssh -N -L 3300:127.0.0.1:3300 -L 8025:127.0.0.1:8025 -L 16686:127.0.0.1:16686 -L 9090:127.0.0.1:9090 -L 9093:127.0.0.1:9093 root@<server>
```

| Address | Shows |
| --- | --- |
| `http://localhost:3300` | Dashboards (Grafana); user `admin`, password `GRAFANA_PASSWORD` in `secrets.env` |
| `http://localhost:8025` | Every email staging sent (Mailpit); none reaches a person |
| `http://localhost:16686` | Traces (Jaeger) |
| `http://localhost:9090`, `http://localhost:9093` | Metrics and alert rules (Prometheus); firing alerts (Alertmanager) |

`sudo storebuilder status` says what is live; `sudo storebuilder logs <service>` follows a log; `sudo storebuilder platform …`, `events …` and `flags …` are the [operators' commands](platform-cli.md).

## Deploy

A merge to `main` deploys by itself. By hand: run the workflow **Staging** again. On the server, a commit whose images are already there: `sudo storebuilder deploy <commit>`.

What happens, in order. Until the switch, nothing the visitors see is touched.

1. The images are fetched, and the release's own validators check the settings.
2. Services whose definition changed are restarted; roles, bucket and search key are made sure of.
3. The migrations run.
4. The release starts beside the live one, in the free slot, and must stay healthy for 15 seconds.
5. The edge moves to it. Then the check: version, readiness, the admin and its settings, and a purchase with cash on delivery in the store `staging-check`.
6. The old release finishes its requests and stops.

**When it fails**, the workflow is red and its log ends with the reason:

| It says | Meaning | Do |
| --- | --- | --- |
| `The live release … was not touched` | It failed before the switch | Read the log lines above it; fix and merge |
| `Rolled back: … is live again` | The check after the switch failed | The same. The migrations stay ([Migrate](#migrate)) |
| `THE ROLLBACK FAILED TOO` | Something both releases need is down | [Something does not answer](#something-does-not-answer) |
| `does not accept its settings` | A new setting is missing or wrong | A setting of the server: edit `site.env`, then deploy again. A new secret: `infra/staging/bin/storebuilder` must make it |
| `another deployment, backup or restore is running` | One at a time | Wait, then run the workflow again |
| `The registry refused the token` | The images cannot be read | The package's settings on GitHub must allow this repository |

After a change of `site.env`: `sudo storebuilder restart`, which deploys the live release again, in the same way.

## Roll back

For a release that passed its check and turned out bad:

```bash
sudo storebuilder rollback            # to the release before
sudo storebuilder rollback <commit>   # to another that is still on the server
```

It starts that release beside the live one, checks it and switches, exactly as a deployment does, without migrations. It takes about a minute. The next merge to `main` deploys again, so revert the bad change in the repository as well.

A rollback does not undo a migration, a change of `site.env`, or a new version of a data service.

## Migrate

Migrations run in every deployment, before the release starts, while the old release still works on the database. That is why each change follows expand → migrate → contract ([infrastructure §6.3](../architecture/08-infrastructure-and-operations.md#63-database-migrations)).

**A migration failed.** The deployment stops and the live release was not touched. Each migration is one transaction, so the failed one left nothing behind; those before it stay. An exception is a migration that builds an index concurrently, which can leave an invalid index:

```sql
SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;
```

Drop what it names, then deploy again. Common causes: `lock timeout` (a long transaction held the table: deploy again), or data that does not meet a new constraint (fix the data in a migration of its own).

To look at the database: `sudo docker exec -it sb-platform-postgres-1 psql -U postgres storebuilder`. Never change a table by hand.

## Restore

A full copy is made every night at 01:17 UTC and kept for seven days. Changes in between are archived within five minutes, so the database can be restored **to any moment** since the oldest copy.

**A drill** changes nothing and says what the restored database holds. Do one every quarter, and before a risky migration:

```bash
sudo storebuilder restore
sudo storebuilder restore --to '2026-12-24 09:30:00+00'
```

**For real**, when data was damaged. Decide the last good moment first; everything after it is lost.

```bash
sudo storebuilder backup    # the state of now, to look at later
sudo storebuilder restore --to '<moment>' --activate
sudo storebuilder platform search reindex --all
```

Staging is down while the changes are replayed, usually for a few minutes. Afterwards:

- The database before is kept in its volume (`docker volume ls`). Remove it once nobody needs it: `docker volume rm <name>`.
- Jobs that waited in the queues are gone. `sudo storebuilder events status` shows events that were not published yet; they go out by themselves.
- Orders and payments between the moment and now are gone from the database, but not at the payment provider: follow [payment anomalies](payment-anomalies.md).
- Make a new full copy: `sudo storebuilder backup`.

**The server is lost.** Set up a new one (steps 1, 2, 4 and 5), then bring back the copy of `/opt/storebuilder/backups`:

1. Unpack the newest `backups/files/settings-….tar.gz` into `/opt/storebuilder`: it holds `config/` with the secrets.
2. Deploy. It starts with an empty database.
3. `sudo storebuilder restore --activate`.
4. The uploads: `gzip -dc backups/files/uploads-….tar.gz | sudo docker exec -i sb-platform-storage-1 tar -C / -xf -`, then `sudo docker restart sb-platform-storage-1`.

This works only with a copy off the server: set `BACKUP_COPY_TO` in `site.env`.

## Leaked secret

- **The deploy key:** make a new one, run `provision.sh --deploy-key` with it, replace the secret on GitHub. The old key stops working at once. It could deploy a published release, nothing else.
- **A password of a service** (`…_PASSWORD`, `STORAGE_SECRET_KEY`, `MEILISEARCH_MASTER_KEY`; with the last, remove `MEILISEARCH_API_KEY` too): delete its line from `secrets.env`, then `sudo storebuilder restart`, which makes a new one. `POSTGRES_PASSWORD` is only used when a database is first made; change it in the database as well. Until the restart ends, the live release cannot open new connections.
- **`STOREFRONT_SERVICE_KEYS`, `PREVIEW_TOKEN_KEYS`:** put a new key first, `k2:<64 hexadecimal digits>,k1:<the old one>`, restart, then remove the old one and restart again.
- **`CREDENTIAL_KEYS`:** three steps, and none can be left out.
  1. Add the new key first in the same way, **keep the old one**, and restart. New secrets are sealed with the new key; old ones still open.
  2. `sudo storebuilder platform secrets rotate` seals every other secret with it, and says how many each key still holds.
  3. When the old key holds none, take it out and restart. **Keep it in the safe place for as long as backups are kept** (35 days): a restored database needs it. After a leak, merchants renew their providers' credentials instead.

**The drill.** Once a year, and before launch, rotate every one of them on staging in this order, then `sudo storebuilder check`. Write the date and what surprised you into the [go-live checklist](go-live.md).

## Something does not answer

`sudo storebuilder status` names every service and its state. Then:

1. **A service is restarting or unhealthy:** `sudo storebuilder logs <service>`. `sudo docker restart sb-platform-<service>-1` for one of the platform's.
2. **Everything runs:** `sudo storebuilder check` says which part fails, as a browser sees it. After a recent deployment, [roll back](#roll-back).
3. **No certificate** (`storebuilder logs edge`): the domain does not point here, port 80 is closed, or the authority's weekly limit is reached.
4. **Memory:** `docker stats --no-stream`. A process above its limit is stopped and started again by Docker.
5. **The server itself does not answer:** restart it at the provider. Everything starts by itself.

## The checkout changed

Every day, and after every deployment, the server opens its own checkout as a shopper does and compares the policy, the scripts and the forms with what we made. This is about card fraud: treat it as an [incident](incidents.md) of severity 1 until it is explained.

1. `sudo storebuilder checkout-page` says what differs. An error about reaching a page is an outage, not a change.
2. **A release changed it on purpose** and the check was not told: correct `tools/infra/src/deployed/checkout-page.ts` with the change, never by loosening it afterwards.
3. **Anything else:** keep the page (`curl -i`), [roll back](#roll-back), and compare again. If it still differs, something between the storefront and the shopper changes it: look at `/opt/storebuilder/run/edge`, at who signed in to the server (`last`, `journalctl -u ssh`), and take the storefront offline until it is clear.

## The security contact expires

`/.well-known/security.txt` says until when it holds, at most a year. Every deployment moves the date on; without one for ten months: `sudo storebuilder restart`.

## Jobs wait

`sudo storebuilder logs worker`, then `sudo storebuilder events status` and `events dead-letters`. One queue: the service behind it is slow or away (email: the relay; `search-index`: Meilisearch; `payments`: [payment anomalies](payment-anomalies.md)). Every queue: the worker is stuck; `sudo storebuilder restart`.

## The database is slow

`sudo storebuilder slow-queries` lists where its time goes since the counters began; `slow-queries --reset` starts them again, before a release for example. Statements over a second are in `sudo storebuilder logs postgres`. More: [answers are slow](service-levels.md#answers-are-slow).

## The search index falls behind

The hourly check found differences and repaired them, more than once in three hours, so events do not reach the index. Look for `search.` in the worker's log and for dead letters (`sudo storebuilder events dead-letters`). When the cause is fixed: `sudo storebuilder platform search reindex --all`.

## A backup is missing

- **The nightly copy:** `systemctl status storebuilder-backup` and `journalctl -u storebuilder-backup`; then `sudo storebuilder backup`.
- **Changes are not archived:** `sudo storebuilder logs postgres` shows `archive command failed`, almost always because the disk is full. PostgreSQL keeps every change until it is archived, so the disk fills faster: act now.
- **The copy elsewhere:** `journalctl -u storebuilder-watch`; the other machine is away, full, or refuses root's key.

## The disk fills up

`df -h /`, then `docker system df` and `du -sh /opt/storebuilder/*`. Safe to remove: images nothing uses (`docker image prune --all`; a rollback to an older release then needs a deployment), and the volumes of databases that were replaced by a restore. Never `docker volume prune`: it removes data.
