// `pnpm platform`: what platform operators do from a terminal until the platform console exists
// (PLT-001…003 in P7; security §13). Every command is audited with the operator's name.
import { decodeTypeId, encodeTypeId, ID_PREFIXES } from '@sb/core';

import type { StaffAdmin } from '../modules/platform/application/staff-admin.ts';
import type { CollectionRebuilder } from './collection-rebuild.ts';
import type { KeyRotation } from './key-rotation.ts';
import type { SearchReindexer } from './search-reindex.ts';
import type { SecondFactorReset } from './second-factor-reset.ts';
import type { ThemeBackfill } from './theme-backfill.ts';
import { STORE_TRANSITIONS, type StoreStatus } from '../modules/tenancy/domain/lifecycle.ts';
import { plansCommand, type PlansCommandDependencies } from './plans-command.ts';
import { type PlatformDirectory, SEARCH_LIMIT, type StoreDetails } from './platform-directory.ts';
import type { ReturnedPayments } from './returned-payments.ts';
import type { StoreStatusChanger } from './store-status.ts';
import type { StuckPayments } from './stuck-payments.ts';

export const PLATFORM_USAGE = `Usage: pnpm platform <command>
  organizations find <text>        by TypeID, name, or a member's exact email address
  stores find <text>               by TypeID, handle, name, hostname, or organization TypeID
  stores show <store>              one store in detail (TypeID, handle or hostname)
  stores set-status <store> <status> --reason <text>
                                   trial, active, past_due, suspended or closed, as the
                                   lifecycle allows; the reason is kept in the audit log
  collections rebuild <store>      matches every automated collection of the store again; the
                                   worker does it within moments
  search reindex <store>           rewrites the store's products in the search index
  search reindex --all             builds a new search index of every store and swaps it in
  themes install-default <store>   installs and publishes the default theme in a store that
                                   has no published theme
  themes install-default --all     the same in every store that has none
  payments stuck                   payments without an order, and refunds without an answer
  payments mark-returned <store> <payment> --reason <text>
                                   records that the money of a payment without an order went
                                   back to the shopper outside the platform
  plans list                       every version of every plan, with its price
  plans show <code>                the newest version of a plan, as the JSON publish takes
  plans publish <file>             publishes a plan, or a new version of one, from a JSON file;
                                   stores keep the version they have
  plans set-visibility <code> <version> <visibility>
                                   public (offered), hidden (given by staff) or legacy
  accounts reset-mfa <email> --reason <text>
                                   takes the second factor off an account whose owner lost
                                   it, and ends its sessions
  secrets rotate                   seals every stored secret with the newest of
                                   CREDENTIAL_KEYS and says what each key still seals
  staff list                       platform staff, revoked members included
  staff grant <email> <role>       makes an existing account staff: support, finance,
                                   trust_safety or admin; also changes the role
  staff revoke <email>             ends an account's staff access
Every command is recorded in the platform audit log with your name.`;

export interface PlatformCommandDependencies extends PlansCommandDependencies {
  readonly directory: Pick<
    PlatformDirectory,
    'findOrganizations' | 'findStores' | 'resolveStore' | 'showStore'
  >;
  readonly statuses: Pick<StoreStatusChanger, 'change'>;
  readonly collections: Pick<CollectionRebuilder, 'rebuild'>;
  readonly search: Pick<SearchReindexer, 'reindex'>;
  readonly themes: Pick<ThemeBackfill, 'installDefault'>;
  /** Absent without the system data source, which alone may write platform staff. */
  readonly staff: Pick<StaffAdmin, 'list' | 'grant' | 'revoke'> | undefined;
  /** Absent without the system data source, which alone reads across stores. */
  readonly stuck: Pick<StuckPayments, 'payments' | 'refunds'> | undefined;
  /** Absent without the system data source, which alone reads across stores. */
  readonly keys: Pick<KeyRotation, 'rotate' | 'inUse'> | undefined;
  readonly accounts: Pick<SecondFactorReset, 'reset'>;
  readonly returned: Pick<ReturnedPayments, 'markReturned'>;
}

const STATUSES = Object.keys(STORE_TRANSITIONS) as StoreStatus[];

function isStatus(value: string): value is StoreStatus {
  return (STATUSES as string[]).includes(value);
}

function describeStore(store: StoreDetails): string[] {
  const { organization, subscription } = store;
  const plan =
    subscription === null
      ? 'none'
      : `${subscription.planCode} v${String(subscription.planVersion)}, ${subscription.status}` +
        (subscription.trialEndsAt === null
          ? ''
          : ` until ${subscription.trialEndsAt.toISOString()}`);
  const dates = [
    store.createdAt.toISOString(),
    ...(store.provisionedAt === null ? [] : [`provisioned ${store.provisionedAt.toISOString()}`]),
    ...(store.closedAt === null ? [] : [`closed ${store.closedAt.toISOString()}`]),
  ];
  return [
    `${store.name}  ${encodeTypeId('store', store.id)}`,
    `  handle         ${store.handle}`,
    `  status         ${store.status} since ${store.statusChangedAt.toISOString()}`,
    `  organization   ${organization.name}  ${encodeTypeId('org', organization.id)}  ${organization.status}, owner ${organization.ownerEmail}`,
    `  plan           ${plan}`,
    `  locale         ${store.countryCode}  ${store.currencyCode}  ${store.timezone}  ${store.defaultLocale}`,
    `  created        ${dates.join(', ')}`,
    ...store.domains.map(
      (domain) =>
        `  domain         ${domain.hostname}  ${domain.kind}${domain.isPrimary ? ', primary' : ''}, ${domain.verificationStatus}, TLS ${domain.tlsStatus}`,
    ),
    `  members        ${String(store.storeMemberCount)} store member(s), ${String(store.organizationMemberCount)} organization member(s)`,
  ];
}

function printLimitHint(found: number, print: (line: string) => void): void {
  if (found >= SEARCH_LIMIT) {
    print(`Only the first ${String(SEARCH_LIMIT)} matches are listed: narrow the search.`);
  }
}

/** The text after `--reason`, or undefined when there is none. */
function reasonOf(options: readonly string[]): string | undefined {
  if (options.length !== 2 || options[0] !== '--reason') return undefined;
  const reason = options[1]?.trim();
  return reason === undefined || reason === '' ? undefined : reason;
}

async function storesCommand(
  [action, reference, ...rest]: readonly string[],
  deps: PlatformCommandDependencies,
): Promise<number | undefined> {
  const { directory, statuses, operator, print } = deps;
  if (action === 'find' && reference !== undefined && rest.length === 0) {
    const found = await directory.findStores(reference, operator);
    if (found.length === 0) print(`No store matches "${reference}".`);
    for (const store of found) {
      print(
        `${encodeTypeId('store', store.id)}  ${store.handle}  ${store.status}  ${store.name}  (${store.organizationName})`,
      );
    }
    printLimitHint(found.length, print);
    return 0;
  }
  const isShow = action === 'show' && rest.length === 0;
  const isSetStatus = action === 'set-status' && rest.length >= 1;
  if (reference === undefined || !(isShow || isSetStatus)) return undefined;
  let status: StoreStatus | undefined;
  let reason: string | undefined;
  if (isSetStatus) {
    const [to = '', ...options] = rest;
    if (!isStatus(to)) {
      print(`Unknown status ${to}: one of ${STATUSES.join(', ')}.`);
      return 2;
    }
    reason = reasonOf(options);
    if (reason === undefined) {
      print('set-status needs --reason <text>: it is kept in the audit log.');
      return 2;
    }
    status = to;
  }
  const storeId = await directory.resolveStore(reference);
  if (storeId === null) {
    print(`No store is named "${reference}" (TypeID, handle or hostname).`);
    return 1;
  }
  if (status === undefined || reason === undefined) {
    const details = await directory.showStore(storeId, operator);
    if (details === null) {
      print(`No store is named "${reference}" (TypeID, handle or hostname).`);
      return 1;
    }
    for (const line of describeStore(details)) print(line);
    return 0;
  }
  const changed = await statuses.change({ storeId, to: status, reason, operator });
  if (!changed.ok) {
    print(changed.error.message);
    return 1;
  }
  const store = changed.value;
  print(`${store.name}  ${encodeTypeId('store', store.id)}: ${store.from} → ${store.status}.`);
  return 0;
}

async function collectionsCommand(
  [action, reference, ...rest]: readonly string[],
  { directory, collections, operator, print }: PlatformCommandDependencies,
): Promise<number | undefined> {
  if (action !== 'rebuild' || reference === undefined || rest.length > 0) return undefined;
  const storeId = await directory.resolveStore(reference);
  if (storeId === null) {
    print(`No store is named "${reference}" (TypeID, handle or hostname).`);
    return 1;
  }
  const count = await collections.rebuild({ storeId, operator });
  print(
    count === 0
      ? `${encodeTypeId('store', storeId)} has no automated collections.`
      : `${encodeTypeId('store', storeId)}: ${String(count)} automated collection(s) queued for a rebuild.`,
  );
  return 0;
}

async function searchCommand(
  [action, reference, ...rest]: readonly string[],
  { directory, search, operator, print }: PlatformCommandDependencies,
): Promise<number | undefined> {
  if (action !== 'reindex' || reference === undefined || rest.length > 0) return undefined;
  if (reference === '--all') {
    const run = await search.reindex({ storeId: null, operator });
    print(`Reindex ${run} of every store queued; the worker swaps the new index in at the end.`);
    return 0;
  }
  const storeId = await directory.resolveStore(reference);
  if (storeId === null) {
    print(`No store is named "${reference}" (TypeID, handle or hostname).`);
    return 1;
  }
  const run = await search.reindex({ storeId, operator });
  print(`${encodeTypeId('store', storeId)}: reindex ${run} queued.`);
  return 0;
}

async function themesCommand(
  [action, reference, ...rest]: readonly string[],
  { directory, themes, operator, print }: PlatformCommandDependencies,
): Promise<number | undefined> {
  if (action !== 'install-default' || reference === undefined || rest.length > 0) {
    return undefined;
  }
  if (reference === '--all') {
    const done = await themes.installDefault({ storeId: null, operator });
    print(
      `Default theme installed in ${String(done.installed)} of ${String(done.stores)} store(s).`,
    );
    return 0;
  }
  const storeId = await directory.resolveStore(reference);
  if (storeId === null) {
    print(`No store is named "${reference}" (TypeID, handle or hostname).`);
    return 1;
  }
  const done = await themes.installDefault({ storeId, operator });
  print(
    done.installed === 0
      ? `${encodeTypeId('store', storeId)} has a published theme already.`
      : `${encodeTypeId('store', storeId)}: the default theme is installed and published.`,
  );
  return 0;
}

/** Enough for a person to work through at once. */
const STUCK_LIMIT = 50;

async function paymentsCommand(
  [action, reference, payment, ...options]: readonly string[],
  { directory, stuck, returned, operator, print }: PlatformCommandDependencies,
): Promise<number | undefined> {
  if (action === 'stuck' && reference === undefined) {
    if (stuck === undefined) {
      print('payments stuck needs SYSTEM_DATABASE_URL, the address of the sb_system role.');
      return 1;
    }
    const payments = await stuck.payments(STUCK_LIMIT);
    const refunds = await stuck.refunds(STUCK_LIMIT);
    if (payments.length + refunds.length === 0) print('Nothing is stuck.');
    for (const { storeId, sessionId, provider, mode, status, since, ...money } of payments) {
      print(
        `payment  ${encodeTypeId('store', storeId)}  ${encodeTypeId(ID_PREFIXES.paymentSession, sessionId)}  ${provider}, ${mode}, ${status}  ${String(money.amount)} ${money.currencyCode} (minor units)  since ${since.toISOString()}`,
      );
    }
    for (const { storeId, orderId, refundId, since } of refunds) {
      print(
        `refund   ${encodeTypeId('store', storeId)}  ${encodeTypeId(ID_PREFIXES.order, orderId)}  ${encodeTypeId(ID_PREFIXES.refund, refundId)}  since ${since.toISOString()}`,
      );
    }
    return 0;
  }
  if (action !== 'mark-returned' || reference === undefined || payment === undefined) {
    return undefined;
  }
  const reason = reasonOf(options);
  if (reason === undefined) {
    print('mark-returned needs --reason <text>: it is kept in the audit log.');
    return 2;
  }
  const sessionId = decodeTypeId(ID_PREFIXES.paymentSession, payment);
  if (!sessionId.ok) {
    print(`${payment} is not a payment (ps_…).`);
    return 2;
  }
  const storeId = await directory.resolveStore(reference);
  if (storeId === null) {
    print(`No store is named "${reference}" (TypeID, handle or hostname).`);
    return 1;
  }
  const marked = await returned.markReturned({
    storeId,
    sessionId: sessionId.value,
    reason,
    operator,
  });
  print(marked.ok ? `${payment} is recorded as given back.` : marked.error.message);
  return marked.ok ? 0 : 1;
}

async function accountsCommand(
  [action, email, ...options]: readonly string[],
  { accounts, operator, print }: PlatformCommandDependencies,
): Promise<number | undefined> {
  if (action !== 'reset-mfa' || email === undefined) return undefined;
  const reason = reasonOf(options);
  if (reason === undefined) {
    print('reset-mfa needs --reason <text>: how you made sure of the person, for the audit log.');
    return 2;
  }
  const result = await accounts.reset({ account: { email }, reason, operator });
  print(result.ok ? `${email} signs in with the password alone now.` : result.error.message);
  return result.ok ? 0 : 1;
}

async function secretsCommand(
  [action, ...rest]: readonly string[],
  { keys, operator, print }: PlatformCommandDependencies,
): Promise<number | undefined> {
  if (action !== 'rotate' || rest.length > 0) return undefined;
  if (keys === undefined) {
    print('secrets rotate needs SYSTEM_DATABASE_URL, the address of the sb_system role.');
    return 1;
  }
  const { keyId, sealed, unopened } = await keys.rotate(operator);
  for (const [table, count] of Object.entries(sealed)) {
    print(`${table}: ${String(count)} sealed again with ${keyId}.`);
  }
  if (unopened > 0) {
    print(`${String(unopened)} secret(s) do not open with any configured key and were left.`);
  }
  const inUse = [...(await keys.inUse())];
  for (const [key, count] of inUse) print(`Key ${key} seals ${String(count)} secret(s).`);
  print(
    inUse.every(([key]) => key === keyId)
      ? 'No other key is needed by this database. A backup from before still needs the old one.'
      : 'Some secrets were changed meanwhile: run it again.',
  );
  return unopened === 0 ? 0 : 1;
}

async function staffCommand(
  [action, email, ...rest]: readonly string[],
  deps: PlatformCommandDependencies,
): Promise<number | undefined> {
  const { staff, operator, print } = deps;
  const known =
    (action === 'list' && email === undefined) ||
    (action === 'grant' && email !== undefined && rest.length === 1) ||
    (action === 'revoke' && email !== undefined && rest.length === 0);
  if (!known) return undefined;
  if (staff === undefined) {
    print('Staff commands need SYSTEM_DATABASE_URL, the address of the sb_system role.');
    return 1;
  }
  if (action === 'list' || email === undefined) {
    const members = await staff.list();
    if (members.length === 0) print('No platform staff.');
    for (const member of members) {
      print(
        `${member.email}  ${member.role}  ${member.isActive ? 'active' : 'revoked'}  ${member.name}`,
      );
    }
    return 0;
  }
  const result =
    action === 'grant'
      ? await staff.grant({ email, role: rest[0] ?? '', operator })
      : await staff.revoke({ email, operator });
  if (!result.ok) {
    if (result.error.issues.length === 0) print(result.error.message);
    for (const issue of result.error.issues) print(`${issue.path}: ${issue.message}`);
    return 1;
  }
  const member = result.value;
  print(
    member.isActive
      ? `${member.email} is platform staff: ${member.role}.`
      : `${member.email} no longer has platform staff access.`,
  );
  return 0;
}

/** Runs one command; returns the process's exit code: 0 done, 1 refused, 2 not understood. */
export async function runPlatformCommand(
  args: readonly string[],
  deps: PlatformCommandDependencies,
): Promise<number> {
  const [group, ...rest] = args;
  let code: number | undefined;
  if (
    group === 'organizations' &&
    rest[0] === 'find' &&
    rest.length === 2 &&
    rest[1] !== undefined
  ) {
    const found = await deps.directory.findOrganizations(rest[1], deps.operator);
    if (found.length === 0) deps.print(`No organization matches "${rest[1]}".`);
    for (const organization of found) {
      deps.print(
        `${encodeTypeId('org', organization.id)}  ${organization.name}  ${organization.status}  owner ${organization.ownerEmail}  ${String(organization.storeCount)} store(s)`,
      );
    }
    printLimitHint(found.length, deps.print);
    code = 0;
  } else if (group === 'stores') {
    code = await storesCommand(rest, deps);
  } else if (group === 'collections') {
    code = await collectionsCommand(rest, deps);
  } else if (group === 'search') {
    code = await searchCommand(rest, deps);
  } else if (group === 'themes') {
    code = await themesCommand(rest, deps);
  } else if (group === 'payments') {
    code = await paymentsCommand(rest, deps);
  } else if (group === 'plans') {
    code = await plansCommand(rest, deps);
  } else if (group === 'accounts') {
    code = await accountsCommand(rest, deps);
  } else if (group === 'secrets') {
    code = await secretsCommand(rest, deps);
  } else if (group === 'staff') {
    code = await staffCommand(rest, deps);
  }
  if (code === undefined) {
    deps.print(PLATFORM_USAGE);
    return 2;
  }
  return code;
}
