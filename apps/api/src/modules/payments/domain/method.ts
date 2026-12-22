// A payment method of a store (PAY-001, PAY-003, PAY-006): a gateway through the merchant's own
// account, whose test and live accounts are two methods, or a manual one with instructions.
import type { FieldIssue, Uuid } from '@sb/core';

export type PaymentMode = 'test' | 'live';

export interface PaymentMethod {
  readonly id: Uuid;
  readonly provider: string;
  readonly mode: PaymentMode;
  readonly displayName: string;
  readonly enabled: boolean;
  readonly position: number;
  /** For the shopper, of a manual method; empty for a gateway. */
  readonly instructions: string;
  /** The end of the credential, all that is shown of it; `null` for a manual method. */
  readonly credentialsHint: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const HINT_LENGTH = 4;

/** The last characters of a credential, enough to recognize it by. */
export function hintOf(credential: string): string {
  return credential.slice(-HINT_LENGTH);
}

export interface MethodRules {
  /** `null` for a manual method, which takes any currency. */
  readonly currencies: readonly string[] | null;
  readonly manual: boolean;
}

/** What is wrong with a change to a method, before anything is stored. */
export function methodIssues(
  rules: MethodRules,
  change: {
    readonly enabled: boolean;
    readonly credentials: boolean;
    readonly instructions: boolean;
  },
  storeCurrency: string,
): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (rules.manual && change.credentials) {
    issues.push({
      path: 'credentials',
      code: 'not_allowed',
      message: 'This payment method has no credentials.',
    });
  }
  if (!rules.manual && change.instructions) {
    issues.push({
      path: 'instructions',
      code: 'not_allowed',
      message: 'Only a manual payment method has instructions.',
    });
  }
  if (change.enabled && rules.currencies !== null && !rules.currencies.includes(storeCurrency)) {
    issues.push({
      path: 'enabled',
      code: 'unsupported_currency',
      message: `This provider does not take the store’s currency, ${storeCurrency}.`,
    });
  }
  return issues;
}
