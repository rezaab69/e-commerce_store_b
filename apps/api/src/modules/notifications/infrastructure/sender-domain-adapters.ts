// What a store's own sender address needs of the outside (P7.8.4): a key pair, its sealing, DNS.
import { generateKeyPair } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { promisify } from 'node:util';

import type { Uuid } from '@sb/core';

import type { SecretBox } from '../../../runtime/security/key-management.ts';
import { senderKeyContext } from '../../../runtime/security/sealed-contexts.ts';
import type { KeyPair, KeyVault, TextRecords } from '../application/sender-domains.ts';

const generate = promisify(generateKeyPair);

/** 2048 bits: what mailbox providers ask for, and still one TXT record. */
const RSA_BITS = 2048;

export async function makeDkimKeys(): Promise<KeyPair> {
  const { privateKey, publicKey } = await generate('rsa', { modulusLength: RSA_BITS });
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}

export function keyVault(box: Pick<SecretBox, 'seal' | 'open'>): KeyVault {
  return {
    seal: (storeId: Uuid, senderId, privateKey) =>
      box.seal(privateKey, senderKeyContext(storeId, senderId)),
    open: (storeId, senderId, sealed) => box.open(sealed, senderKeyContext(storeId, senderId)),
  };
}

const DNS_TIMEOUT_MS = 4_000;
const DNS_TRIES = 2;

/** DNS answers that say there is no such record, unlike an answer that did not come. */
const NO_RECORD = new Set(['ENOTFOUND', 'ENODATA']);

export function dnsTextRecords(
  dns: Pick<Resolver, 'resolveTxt'> = new Resolver({ timeout: DNS_TIMEOUT_MS, tries: DNS_TRIES }),
): TextRecords {
  return async (name) => {
    try {
      // A long record comes in parts.
      return (await dns.resolveTxt(name)).map((parts) => parts.join(''));
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : '';
      return NO_RECORD.has(code) ? [] : null;
    }
  };
}
