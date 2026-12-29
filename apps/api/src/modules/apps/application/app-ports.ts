// What apps store and ask of others (P8-WP3; ADR-027).
import type {
  ApiTokenPermission,
  AppCategory,
  AppExtension,
  OAuthError,
  Permission,
} from '@sb/contracts';
import type { Clock, IdGenerator, Result, Uuid } from '@sb/core';

import type { Outcome } from './ports.ts';

/** A secret as the database keeps it. */
interface Sealed {
  readonly ciphertext: Buffer;
  readonly keyId: string;
}

export type AppKind = 'custom' | 'partner';

export interface AppRecord {
  readonly id: Uuid;
  readonly organizationId: Uuid;
  readonly kind: AppKind;
  /** The one store of a custom app. */
  readonly storeId: Uuid | null;
  readonly name: string;
  readonly permissions: readonly ApiTokenPermission[];
  readonly redirectUrls: readonly string[];
  readonly embedUrl: string | null;
  readonly events: { readonly url: string; readonly topics: readonly string[] } | null;
  readonly extensions: readonly AppExtension[];
  readonly secret: Sealed;
  readonly secretHint: string;
  readonly previousSecret: (Sealed & { readonly until: Date }) | null;
  readonly createdBy: Uuid;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Apps as organizations register them, those that were deleted apart. */
export interface AppRepository {
  find(id: Uuid): Promise<AppRecord | null>;
  findMany(ids: readonly Uuid[]): Promise<readonly AppRecord[]>;
  /** Oldest first. */
  listOf(organizationId: Uuid): Promise<readonly AppRecord[]>;
  /** Holds back other registrations of the organization, so that its apps are counted. */
  lock(organizationId: Uuid): Promise<void>;
  insert(app: AppRecord): Promise<void>;
  update(app: AppRecord): Promise<void>;
  delete(id: Uuid, now: Date): Promise<void>;
}

/** What merchants read of an app before they install it. */
export interface ListingText {
  readonly tagline: string;
  readonly description: string;
  readonly category: AppCategory;
  readonly installUrl: string;
  readonly supportEmail: string;
  readonly privacyUrl: string;
}

type ListingStatus = 'waiting' | 'reviewing' | 'accepted' | 'returned' | 'replaced' | 'withdrawn';

/** A listing as it was sent for review; the accepted one of an app is in the marketplace. */
export interface ListingRecord extends ListingText {
  readonly id: Uuid;
  readonly appId: Uuid;
  readonly organizationId: Uuid;
  readonly name: string;
  readonly permissions: readonly ApiTokenPermission[];
  readonly eventTopics: readonly string[];
  readonly extensions: readonly AppExtension[];
  readonly status: ListingStatus;
  readonly note: string | null;
  readonly createdAt: Date;
  readonly decidedAt: Date | null;
}

export interface ListingSearch {
  readonly query: string | null;
  readonly category: AppCategory | null;
  readonly after: { readonly name: string; readonly id: Uuid } | null;
  readonly limit: number;
}

export interface ListingRepository {
  /** The newest first, so many at most. */
  listOf(organizationId: Uuid, limit: number): Promise<readonly ListingRecord[]>;
  insert(listing: ListingRecord): Promise<void>;
  /** Whatever still waits for its review. */
  replaceOpen(appId: Uuid, now: Date): Promise<void>;
  /** The listing and whatever waits; whether there was any. */
  withdraw(appId: Uuid, now: Date): Promise<boolean>;
  /** Whether the app is in the marketplace or under review, by the name it has now. */
  holdsName(appId: Uuid): Promise<boolean>;
  /** What the marketplace has of the app. */
  listed(appId: Uuid): Promise<ListingRecord | null>;
  /** Of the marketplace, by name. */
  search(what: ListingSearch): Promise<readonly ListingRecord[]>;
}

export interface AppAuditEntry {
  readonly action:
    | 'app.created'
    | 'app.updated'
    | 'app.secret_rotated'
    | 'app.deleted'
    | 'app_listing.submitted'
    | 'app_listing.withdrawn';
  readonly userId: Uuid;
  readonly organizationId: Uuid;
  readonly appId: Uuid;
  readonly summary: Readonly<Record<string, string | readonly string[]>>;
  readonly occurredAt: Date;
}

export interface AppRegistry {
  /** In a transaction of its own, or in the open unit of work. */
  transaction<T>(
    work: (records: {
      readonly apps: AppRepository;
      readonly listings: ListingRepository;
      readonly audit: (entry: AppAuditEntry) => Promise<void>;
    }) => Promise<T>,
  ): Promise<T>;
}

export interface InstallationRecord {
  readonly id: Uuid;
  readonly appId: Uuid;
  readonly permissions: readonly ApiTokenPermission[];
  /** What somebody of the store agreed to; an address the app takes later is not among them. */
  readonly extensions: readonly AppExtension[];
  /** The handles of the embeds and pixels that are switched on. */
  readonly activeExtensions: readonly string[];
  readonly installedBy: Uuid;
  readonly installedAt: Date;
  readonly updatedAt: Date;
  readonly lastUsedAt: Date | null;
}

/** The apps in the open unit's store, those that were uninstalled apart. */
export interface InstallationRepository {
  /** Oldest first. */
  list(): Promise<readonly InstallationRecord[]>;
  find(id: Uuid): Promise<InstallationRecord | null>;
  /** The app's, held until the unit ends: two codes traded at once do not install it twice. */
  ofApp(appId: Uuid): Promise<InstallationRecord | null>;
  insert(installation: InstallationRecord): Promise<void>;
  update(installation: InstallationRecord): Promise<void>;
  uninstall(id: Uuid, now: Date): Promise<void>;
}

export interface CodeRecord {
  readonly id: Uuid;
  readonly appId: Uuid;
  readonly codeHash: string;
  readonly redirectUrl: string;
  readonly codeChallenge: string;
  readonly permissions: readonly ApiTokenPermission[];
  readonly extensions: readonly AppExtension[];
  readonly grantedBy: Uuid;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
}

export interface CodeRepository {
  insert(code: CodeRecord): Promise<void>;
  /** Held until the unit ends, so that a code is traded once. */
  find(codeHash: string): Promise<CodeRecord | null>;
  markUsed(id: Uuid, now: Date): Promise<void>;
  /** Those of the app, or of any app from before `before`. */
  forget(what: { readonly appId: Uuid } | { readonly before: Date }): Promise<void>;
}

export interface TokenRecord {
  readonly id: Uuid;
  readonly appInstallationId: Uuid;
  readonly kind: 'access' | 'refresh';
  readonly tokenHash: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly replacedAt: Date | null;
}

export interface TokenRepository {
  insert(tokens: readonly TokenRecord[]): Promise<void>;
  /** An access token that works at `now`, with what its installation was given. */
  working(
    tokenHash: string,
    now: Date,
  ): Promise<{ readonly installation: InstallationRecord } | null>;
  /** Of an app that is installed; held until the unit ends. */
  findRefresh(tokenHash: string): Promise<{
    readonly token: TokenRecord;
    readonly installation: InstallationRecord;
  } | null>;
  markReplaced(id: Uuid, now: Date): Promise<void>;
  /** All of an installation. */
  end(appInstallationId: Uuid): Promise<void>;
  /** Those over at `now`, and access tokens beyond the newest `keep`. */
  tidy(appInstallationId: Uuid, now: Date, keep: number): Promise<void>;
}

export interface AppSecrets {
  /** `prefix` and 256 random bits. */
  create(prefix: string): { readonly token: string; readonly hash: string };
  hash(token: string): string;
  seal(appId: Uuid, secret: string): Promise<Sealed>;
  open(appId: Uuid, sealed: Sealed): Promise<string>;
}

/** The person who lets an app in, or opens it. */
export interface AppUser {
  readonly userId: Uuid;
  readonly permissions: ReadonlySet<Permission>;
}

/** What merchants are told of an app's maker. */
export interface AppDeveloper {
  readonly name: string;
  readonly websiteUrl: string | null;
}

export interface AppDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly registry: AppRegistry;
  readonly secrets: AppSecrets;
  /** The repositories of the open unit's store. */
  readonly installations: () => InstallationRepository;
  readonly codes: () => CodeRepository;
  readonly tokens: () => TokenRepository;
  /** `plan_limit_exceeded` when the store's plan has no `api.access`. */
  readonly assertIncluded: (storeId: Uuid) => Outcome<void>;
  readonly organizationOf: (storeId: Uuid) => Promise<Uuid | null>;
  readonly developers: (
    organizationIds: readonly Uuid[],
  ) => Promise<ReadonlyMap<Uuid, AppDeveloper>>;
  /** Tells the other modules, in the open unit of work. */
  readonly announce: (
    type: 'app.installed' | 'app.uninstalled' | 'app.extensions_changed',
    installation: InstallationRecord,
  ) => Promise<void>;
}

/** A failure at the token endpoint, with its name in RFC 6749. */
export interface GrantRefusal {
  readonly error: OAuthError;
  readonly description: string;
}

export type Granted<T> = Promise<Result<T, GrantRefusal>>;
