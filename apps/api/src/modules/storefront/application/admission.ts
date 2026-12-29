// Who may read which store through the Storefront API (API design §4; security §5.3). The
// storefront server sends a service token, which names the host a shopper came to or the store;
// a headless storefront sends its publishable key, from an origin the key allows. A draft needs a
// preview token on top, for the same store: the signed one of an editor's session, or the one of a
// shared link, which the themes module looks up. Stores out of service answer `GET /store` only.
import { PUBLISHABLE_KEY_PATTERN } from '@sb/contracts';
import { type KeyRing, SERVICE_TOKEN, verifyToken } from '@sb/contracts/signed-token';
import {
  appError,
  type Clock,
  decodeTypeId,
  err,
  ID_PREFIXES,
  notFoundError,
  ok,
  type Uuid,
} from '@sb/core';

import type {
  StorefrontCaller,
  StorefrontClient,
  StoreProfile,
} from '../../../runtime/tenant/storefront-context.ts';
import { hostnameOf } from '../domain/hostname.ts';
import type { KeyLookup, Outcome, StoreLookup } from './ports.ts';
import { PREVIEW_TOKEN } from '../../themes/index.ts';

/** What a request presents; `undefined` for what it does not send. */
export interface Credentials {
  readonly serviceToken: string | undefined;
  readonly publishableKey: string | undefined;
  readonly previewToken: string | undefined;
  readonly origin: string | undefined;
}

export interface AdmissionDependencies {
  readonly clock: Clock;
  readonly stores: StoreLookup;
  readonly keys: KeyLookup;
  readonly serviceKeys: KeyRing;
  readonly previewKeys: KeyRing;
  /** The theme that the token of a shared preview link opens in the store; `null` for no link. */
  readonly sharedPreview: (storeId: Uuid, token: string) => Promise<Uuid | null>;
}

const NO_CREDENTIAL = appError(
  'unauthenticated',
  'Send a publishable key of the store in X-Publishable-Key.',
);
const TWO_CREDENTIALS = appError(
  'unauthenticated',
  'Send a service token or a publishable key, not both.',
);
const INVALID_TOKEN = appError('unauthenticated', 'The service token is invalid or has expired.');
const INVALID_KEY = appError('unauthenticated', 'The publishable key is invalid or was deleted.');
const INVALID_PREVIEW = appError(
  'unauthenticated',
  'The preview token is invalid, has expired or is for another store.',
);
const ORIGIN_REFUSED = appError(
  'forbidden',
  'The publishable key does not allow requests from this origin.',
);
const STORE_NOT_FOUND = notFoundError('Store');

const SERVED: ReadonlySet<StoreProfile['status']> = new Set(['trial', 'active', 'past_due']);

export class StorefrontAdmission {
  readonly #deps: AdmissionDependencies;

  constructor(deps: AdmissionDependencies) {
    this.#deps = deps;
  }

  /** Whose request it is, as far as this process knows without asking the database. */
  identify({ serviceToken, publishableKey }: Credentials): StorefrontClient | null {
    if (serviceToken !== undefined) {
      const claims = this.#claims(serviceToken);
      if (claims === null) return null;
      return { kind: 'first_party', store: 'host' in claims ? claims.host : claims.storeId };
    }
    const key = publishableKey === undefined ? undefined : this.#deps.keys.known(publishableKey);
    return key === undefined ? null : { kind: 'headless', storeId: key.storeId };
  }

  /** `anyStatus`: also for a store that is suspended or closed. */
  async admit(
    credentials: Credentials,
    { anyStatus }: { readonly anyStatus: boolean },
  ): Outcome<StorefrontCaller> {
    const store = await this.#storeOf(credentials);
    if (!store.ok) return store;
    const { profile, client, ownOrigins } = store.value;
    if (!anyStatus && !SERVED.has(profile.status)) {
      return err(
        appError('forbidden', 'This store is not available.', {
          meta: { storeStatus: profile.status },
        }),
      );
    }
    const preview = await this.#preview(credentials.previewToken, profile.id);
    if (!preview.ok) return preview;
    return ok({
      context: { storeId: profile.id, actor: { kind: 'storefront', client } },
      profile,
      previewThemeId: preview.value,
      ownOrigins,
    });
  }

  #claims(token: string) {
    return verifyToken(SERVICE_TOKEN, this.#deps.serviceKeys, token, this.#deps.clock.now());
  }

  async #storeOf({ serviceToken, publishableKey, origin }: Credentials): Outcome<{
    readonly profile: StoreProfile;
    readonly client: 'first_party' | 'headless';
    readonly ownOrigins: readonly string[];
  }> {
    if (serviceToken !== undefined && publishableKey !== undefined) return err(TWO_CREDENTIALS);
    if (serviceToken !== undefined) {
      const claims = this.#claims(serviceToken);
      if (claims === null) return err(INVALID_TOKEN);
      const storeId =
        'host' in claims ? await this.#storeAt(claims.host) : storeIdOf(claims.storeId);
      const profile = storeId === null ? null : await this.#deps.stores.profile(storeId);
      return profile === null
        ? err(STORE_NOT_FOUND)
        : ok({ profile, client: 'first_party', ownOrigins: [] });
    }
    if (publishableKey === undefined) return err(NO_CREDENTIAL);
    const key = PUBLISHABLE_KEY_PATTERN.test(publishableKey)
      ? await this.#deps.keys.find(publishableKey)
      : null;
    if (key === null) return err(INVALID_KEY);
    // Browsers send `Origin` with every cross-origin call; without one the caller is a server. The
    // list keeps other sites' pages from using the key, it does not make the key a secret.
    if (
      origin !== undefined &&
      key.allowedOrigins.length > 0 &&
      !key.allowedOrigins.includes(origin)
    ) {
      return err(ORIGIN_REFUSED);
    }
    const profile = await this.#deps.stores.profile(key.storeId);
    return profile === null
      ? err(STORE_NOT_FOUND)
      : ok({ profile, client: 'headless', ownOrigins: key.allowedOrigins });
  }

  async #storeAt(host: string): Promise<Uuid | null> {
    const hostname = hostnameOf(host);
    return hostname === null ? null : this.#deps.stores.storeAt(hostname);
  }

  async #preview(token: string | undefined, storeId: Uuid): Outcome<Uuid | null> {
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- whether the header was sent, not a comparison of secrets: verifyToken compares in constant time
    if (token === undefined) return ok(null);
    const claims = verifyToken(
      PREVIEW_TOKEN,
      this.#deps.previewKeys,
      token,
      this.#deps.clock.now(),
    );
    if (claims === null) {
      const shared = await this.#deps.sharedPreview(storeId, token);
      return shared === null ? err(INVALID_PREVIEW) : ok(shared);
    }
    if (storeIdOf(claims.storeId) !== storeId) return err(INVALID_PREVIEW);
    const theme = decodeTypeId(ID_PREFIXES.themeInstance, claims.themeId);
    return theme.ok ? ok(theme.value) : err(INVALID_PREVIEW);
  }
}

function storeIdOf(id: string): Uuid | null {
  const decoded = decodeTypeId(ID_PREFIXES.store, id);
  return decoded.ok ? decoded.value : null;
}
