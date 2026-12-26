import { SEGMENTS_MAX as CONTRACT_MAX } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { SEGMENTS_MAX } from '../domain/segment.ts';
import { customerTestbed } from '../test-support/testbed.ts';
import type { SegmentInput } from './segments.ts';

const VIP: SegmentInput = {
  name: 'Regulars',
  match: 'all',
  conditions: [{ field: 'tag', relation: 'has', value: 'vip' }],
};
const customer = {
  firstName: '',
  lastName: '',
  phone: '',
  note: '',
  tags: [] as string[],
  acceptsMarketing: false,
};
const MISSING = '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as Uuid;

function valueOf<T>(result: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

async function store() {
  const bed = customerTestbed();
  const ada = valueOf(
    await bed.useCases.create({ ...customer, email: 'ada@example.test', tags: ['vip'] }),
  ).customer;
  const eve = valueOf(
    await bed.useCases.create({ ...customer, email: 'eve@example.test' }),
  ).customer;
  return { bed, ada, eve };
}

describe('a segment (CUS-004)', () => {
  it('is counted when it is saved, and when its conditions change', async () => {
    const { bed } = await store();
    const made = valueOf(await bed.segments.create(VIP));
    expect(made).toMatchObject({ customersCount: 1, version: 1, countedAt: bed.clock.now() });

    bed.clock.advance(60_000);
    const changed = valueOf(
      await bed.segments.update(made.id, 1, {
        conditions: [{ field: 'marketing', relation: 'is', value: 'not_subscribed' }],
      }),
    );
    expect(changed).toMatchObject({
      kind: 'updated',
      segment: { name: 'Regulars', customersCount: 2, version: 2, countedAt: bed.clock.now() },
    });
  });

  it('is counted again by the worker, which changes no version', async () => {
    const { bed, eve } = await store();
    const { id } = valueOf(await bed.segments.create(VIP));
    valueOf(await bed.useCases.update(eve.id, 1, { tags: ['vip'] }));
    bed.clock.advance(3_600_000);

    expect(await bed.segments.recount()).toBe(1);
    expect(valueOf(await bed.segments.get(id))).toMatchObject({
      customersCount: 2,
      version: 1,
      countedAt: bed.clock.now(),
    });
  });

  it('has a name of its own, and is saved over by nobody unaware', async () => {
    const { bed } = await store();
    const one = valueOf(await bed.segments.create(VIP));
    valueOf(await bed.segments.create({ ...VIP, name: 'Others' }));

    expect(await bed.segments.create({ ...VIP, name: 'regulars' })).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    expect(await bed.segments.update(one.id, 1, { name: 'others' })).toMatchObject({
      ok: false,
      error: { issues: [{ path: 'name', code: 'taken' }] },
    });
    expect(valueOf(await bed.segments.update(one.id, 7, { name: 'New' }))).toMatchObject({
      kind: 'conflict',
      current: { name: 'Regulars' },
    });
    for (const outcome of [
      await bed.segments.get(MISSING),
      await bed.segments.update(MISSING, 1, {}),
      await bed.segments.delete(MISSING),
    ]) {
      expect(outcome).toMatchObject({ ok: false, error: { code: 'not_found' } });
    }
  });

  it('is kept while a discount is limited to it', async () => {
    const { bed } = await store();
    const { id } = valueOf(await bed.segments.create(VIP));
    bed.inUse.add(id);
    expect(await bed.segments.delete(id)).toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'in_use' } },
    });
    bed.inUse.clear();
    expect(await bed.segments.delete(id)).toEqual({ ok: true, value: null });
  });

  it('is one of at most 200', async () => {
    expect(SEGMENTS_MAX).toBe(CONTRACT_MAX);
    const { bed } = await store();
    for (let index = 0; index < SEGMENTS_MAX; index += 1) {
      valueOf(await bed.segments.create({ ...VIP, name: `Segment ${String(index)}` }));
    }
    expect(await bed.segments.create(VIP)).toMatchObject({
      ok: false,
      error: { code: 'validation_error', issues: [{ code: 'too_many' }] },
    });
  });

  it('narrows the list of customers, and tells other modules who is in it', async () => {
    const { bed, ada, eve } = await store();
    const { id } = valueOf(await bed.segments.create(VIP));
    const query = {
      limit: 10,
      sort: { field: 'createdAt', direction: 'asc' },
      after: null,
      search: null,
      state: null,
      marketing: null,
      tag: null,
    } as const;

    const listed = valueOf(await bed.useCases.list({ ...query, segmentId: id }));
    expect(listed.map((found) => found.id)).toEqual([ada.id]);
    expect(await bed.useCases.list({ ...query, segmentId: MISSING })).toMatchObject({
      ok: false,
      error: { issues: [{ path: 'segmentId' }] },
    });

    expect([...(await bed.membership.of(ada.id, [id, MISSING]))]).toEqual([id]);
    expect([...(await bed.membership.of(eve.id, [id]))]).toEqual([]);
    expect([...(await bed.membership.existing([id, MISSING]))]).toEqual([id]);
    expect((await bed.membership.names([id])).get(id)).toBe('Regulars');
    expect(await bed.segments.count(VIP)).toBe(1);
    expect(
      await bed.segments.list({ ...query, sort: { field: 'name', direction: 'asc' } }),
    ).toHaveLength(1);
  });
});
