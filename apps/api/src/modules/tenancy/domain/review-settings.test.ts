import { ReviewSettings } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { readReviewDocument } from './review-settings.ts';

describe('the settings of reviews as stored (CAT-011)', () => {
  it('ask nobody and show nothing unread until the merchant says otherwise', () => {
    const none = { requestEmails: false, requestAfterDays: 14, moderation: 'all' };
    expect(readReviewDocument(null)).toEqual(none);
    expect(readReviewDocument({ requestAfterDays: 0, moderation: 'none' })).toEqual(none);
    expect(readReviewDocument({ requestAfterDays: 61, requestEmails: 'yes' })).toEqual(none);
    expect(ReviewSettings.parse({ ...none, version: 1 })).toMatchObject(none);
  });

  it('are what the merchant chose', () => {
    const chosen = { requestEmails: true, requestAfterDays: 7, moderation: 'suspicious' };
    expect(readReviewDocument({ ...chosen, later: 1 })).toEqual(chosen);
  });
});
