// Who operates the platform: a member of its staff in the console, or whoever runs a command at a
// terminal of the server, who is no account and is known by the name the terminal gives.
import type { Uuid } from '@sb/core';

import type { AuditActor, AuditSummary } from './audit-log.ts';

export type Operator = string | { readonly staffId: Uuid };

export const operatorActor = (operator: Operator): AuditActor =>
  typeof operator === 'string'
    ? { type: 'system', id: null }
    : { type: 'staff', id: operator.staffId };

/** For the summary of the entry: the name, when there is no account to point at. */
export const operatorNote = (operator: Operator): AuditSummary =>
  typeof operator === 'string' ? { operator } : {};
