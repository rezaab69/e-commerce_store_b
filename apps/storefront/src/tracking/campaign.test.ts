import { describe, expect, it } from 'vitest';

import { campaignOf } from './campaign.ts';

describe('the campaign in an address (MKT-001)', () => {
  it('has the parameters advertisers use, and the network of a click', () => {
    expect(campaignOf('?utm_source=news&utm_medium=email&utm_term=&x=1')).toEqual({
      source: 'news',
      medium: 'email',
    });
    expect(campaignOf('?gclid=abc123')).toEqual({ clickFrom: 'google' });
    expect(campaignOf(`?utm_campaign=${'a'.repeat(300)}`)?.campaign).toHaveLength(100);
    expect(campaignOf('?variant=1')).toBeUndefined();
  });
});
