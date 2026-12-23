import { NOTIFICATION_TYPES } from '@sb/contracts';
import { emailMessages } from '@sb/db';
import { describe, expect, it } from 'vitest';

import { NOTIFICATIONS } from './notification.ts';

describe('the emails of a store', () => {
  it('are the same in the module, the contract and the database', () => {
    const types = Object.keys(NOTIFICATIONS).sort();

    expect([...NOTIFICATION_TYPES].sort()).toEqual(types);
    expect([...emailMessages.type.enumValues].sort()).toEqual(types);
  });
});
