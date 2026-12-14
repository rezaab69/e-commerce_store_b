// The Storefront API's credentials as requests carry them (API design §4): reads the headers, and
// leaves every decision to `StorefrontAdmission`.
import {
  getStorefrontStore,
  PREVIEW_TOKEN_HEADER,
  PUBLISHABLE_KEY_HEADER,
  type RouteContract,
} from '@sb/contracts';
import type { AppError, Result } from '@sb/core';

import type {
  StorefrontAccess,
  StorefrontCaller,
  StorefrontClient,
  StorefrontRequest,
} from '../../../runtime/tenant/storefront-context.ts';
import type { Credentials, StorefrontAdmission } from '../application/admission.ts';

const BEARER = /^Bearer +([^ ]+) *$/i;

function credentialsOf({ headers }: StorefrontRequest): Credentials {
  const header = (name: string): string | undefined => {
    const value = headers[name];
    return Array.isArray(value) ? value.join(', ') : value;
  };
  const authorization = header('authorization');
  return {
    // Anything else in `Authorization` is a token that does not verify.
    serviceToken: authorization === undefined ? undefined : (BEARER.exec(authorization)?.[1] ?? ''),
    publishableKey: header(PUBLISHABLE_KEY_HEADER),
    previewToken: header(PREVIEW_TOKEN_HEADER),
    origin: header('origin'),
  };
}

export class CredentialStorefrontAccess implements StorefrontAccess {
  readonly #admission: StorefrontAdmission;

  constructor(admission: StorefrontAdmission) {
    this.#admission = admission;
  }

  identify(request: StorefrontRequest): StorefrontClient | null {
    return this.#admission.identify(credentialsOf(request));
  }

  resolve(
    request: StorefrontRequest,
    route: RouteContract,
  ): Promise<Result<StorefrontCaller, AppError>> {
    return this.#admission.admit(credentialsOf(request), {
      // The storefront asks which page to show for a store out of service (storefront §6).
      anyStatus: route.operationId === getStorefrontStore.operationId,
    });
  }
}
