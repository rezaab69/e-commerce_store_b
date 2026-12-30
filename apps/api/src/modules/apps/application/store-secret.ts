// Codes and refresh tokens say which store they are of (ADR-027): the token endpoint is not told, and
// looks them up inside that store. The identifier in front is no secret; what follows is.
import { invariant, type Uuid } from '@sb/core';

import type { AppSecrets } from './app-ports.ts';

const HEX = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/;

export function storeSecret(
  secrets: Pick<AppSecrets, 'create'>,
  kind: 'sbc' | 'sbr',
  storeId: Uuid,
): { readonly token: string; readonly hash: string } {
  return secrets.create(`${kind}_${storeId.replaceAll('-', '')}_`);
}

/** The store a code or refresh token names; `null` when it is none of `pattern`. */
export function storeOfSecret(pattern: RegExp, token: string): Uuid | null {
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- both patterns it is given are anchored and of a fixed length
  const hex = pattern.exec(token)?.[1];
  if (hex === undefined) return null;
  const parts = HEX.exec(hex);
  invariant(parts !== null, 'The pattern has 32 hexadecimal digits');
  // Verified boundary: the five groups of a UUID.
  return parts.slice(1).join('-') as Uuid;
}
