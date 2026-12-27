import { PERSONAL_DATA_SECTION_VALUES } from '@sb/contracts';
import { createUuidV7Generator, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { customerTestbed } from '../test-support/testbed.ts';
import {
  type DataSubject,
  type ErasureObstacle,
  PersonalData,
  type PersonalDataHolder,
} from './personal-data.ts';

const ORDER = createUuidV7Generator().next();

/** A customer, and a holder of every section that notes what is asked of it. */
async function world(obstacles: Partial<Record<string, ErasureObstacle>> = {}) {
  const bed = customerTestbed();
  const asked: string[] = [];
  const subjects: DataSubject[] = [];
  for (const section of PERSONAL_DATA_SECTION_VALUES) {
    const holder: PersonalDataHolder = {
      read: (subject) => {
        subjects.push(subject);
        return Promise.resolve([{ of: section }]);
      },
      erase: () => Promise.resolve(void asked.push(section)),
      obstacle: () => Promise.resolve(obstacles[section] ?? null),
    };
    bed.holders.register(section, holder);
  }
  bed.holders.findOrdersWith(() => Promise.resolve([ORDER]));
  const created = await bed.useCases.create({
    email: 'Grace@Example.com',
    firstName: 'Grace',
    lastName: '',
    phone: '',
    note: '',
    tags: [],
    acceptsMarketing: false,
  });
  if (!created.ok) throw new Error('not created');
  return { ...bed, asked, subjects, id: created.value.customer.id };
}

const UNKNOWN = createUuidV7Generator().next();

describe('a copy of a customer’s data (CUS-006)', () => {
  it('has every section in its order, and tells each holder about the orders', async () => {
    const { clock, id, personalData, subjects } = await world();
    const copy = await personalData.copy(id);
    expect(copy).toEqual({
      ok: true,
      value: {
        email: 'grace@example.com',
        exportedAt: clock.now(),
        sections: PERSONAL_DATA_SECTION_VALUES.map((section) => ({
          section,
          records: [{ of: section }],
        })),
      },
    });
    expect(subjects[0]).toEqual({
      customerId: id,
      email: 'grace@example.com',
      orderIds: [ORDER],
    });
    expect(await personalData.copy(UNKNOWN)).toMatchObject({ error: { code: 'not_found' } });
  });
});

describe('the erasure of a customer (CUS-006)', () => {
  it('keeps copies from being made, then asks every holder', async () => {
    const { asked, events, id, personalData } = await world();
    expect(await personalData.erase(id)).toEqual({ ok: true, value: null });
    expect(asked).toEqual([...PERSONAL_DATA_SECTION_VALUES]);
    expect(events.slice(1)).toEqual([
      'copies held',
      'responses about grace@example.com',
      'updated by context',
    ]);
  });

  it.each(['open_orders', 'payment_in_progress'] as const)(
    'erases nothing at all while there are %s',
    async (reason) => {
      // The last section says so: the ones before it must not have gone by then.
      const { asked, id, personalData } = await world({ visits: reason });
      expect(await personalData.erase(id)).toMatchObject({
        ok: false,
        error: { code: 'conflict', meta: { reason } },
      });
      expect(asked).toEqual([]);
    },
  );

  it('finds nobody for an identifier the store does not have', async () => {
    const { personalData } = await world();
    expect(await personalData.erase(UNKNOWN)).toMatchObject({ error: { code: 'not_found' } });
  });
});

describe('the holders', () => {
  it('are complete, and each is there once', () => {
    const data = new PersonalData();
    expect(() => data.holders()).toThrow('customer');
    const holder = { read: () => Promise.resolve([]), erase: () => Promise.resolve() };
    data.register('customer', holder);
    expect(() => {
      data.register('customer', holder);
    }).toThrow('Two holders');
  });

  it('need to be told the orders', async () => {
    await expect(new PersonalData().subject(ORDER, 'grace@example.com')).rejects.toThrow('orders');
    const data = new PersonalData();
    const find = (): Promise<readonly Uuid[]> => Promise.resolve([]);
    data.findOrdersWith(find);
    expect(() => {
      data.findOrdersWith(find);
    }).toThrow('one way');
  });
});
