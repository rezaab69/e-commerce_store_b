// The recovery codes of an account (security §5.1), for whoever lost the authenticator app.
import { createHmac, randomInt } from 'node:crypto';

const RECOVERY_CODE_COUNT = 10;

/** Without letters and digits that are read for one another. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const CODE_LENGTH = 10;

/** Codes such as `7KQ4M-X2PRT`: 49 random bits each, and attempts are limited. */
export function newRecoveryCodes(): readonly string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const letters = Array.from({ length: CODE_LENGTH }, () =>
      ALPHABET.charAt(randomInt(ALPHABET.length)),
    ).join('');
    return `${letters.slice(0, CODE_LENGTH / 2)}-${letters.slice(CODE_LENGTH / 2)}`;
  });
}

/**
 * What is stored of a recovery code: keyed with the secret of the account's authenticator app, which
 * is sealed, so that a stolen copy of the database is no list to guess against.
 */
export function recoveryCodeHash(secret: string, code: string): string {
  return createHmac('sha256', secret).update(normalizeRecoveryCode(code)).digest('hex');
}

/** However it was typed. */
export function normalizeRecoveryCode(code: string): string {
  return code.replaceAll(/[^A-Za-z0-9]/g, '').toUpperCase();
}
