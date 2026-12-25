import { describe, expect, it } from 'vitest';

import { customerTestbed } from '../test-support/testbed.ts';

const ORDER = {
  customerId: null,
  firstName: 'Ada',
  lastName: 'Lovelace',
  phone: '',
  acceptsMarketing: false,
  locale: 'en',
};

describe('signing up for the newsletter (CNT-006)', () => {
  it('makes a customer who agreed, with the time and the source', async () => {
    const bed = customerTestbed();
    await bed.newsletter.execute('Ada@Example.test', 'de');
    const id = await bed.orders.customerOf({ ...ORDER, email: 'ada@example.test' });
    const view = await bed.useCases.get(id);
    expect(view).toMatchObject({
      ok: true,
      value: {
        customer: {
          email: 'ada@example.test',
          state: 'guest',
          locale: 'de',
          consent: { accepted: true, source: 'newsletter', changedAt: bed.clock.now() },
        },
      },
    });
  });

  it('records the consent of a customer the store knows, and only once', async () => {
    const bed = customerTestbed();
    const id = await bed.orders.customerOf({ ...ORDER, email: 'ada@example.test' });
    await bed.newsletter.execute('ada@example.test', 'en');
    const known = await bed.useCases.get(id);
    expect(known).toMatchObject({ value: { customer: { consent: { source: 'newsletter' } } } });
    const events = bed.events.length;
    await bed.newsletter.execute('ada@example.test', 'en');
    expect(bed.events).toHaveLength(events);
  });
});
