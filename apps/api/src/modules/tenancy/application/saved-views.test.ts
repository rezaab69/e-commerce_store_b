import type { Permission } from '@sb/contracts';
import { manualClock, type Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { SavedViews, type SavedViewRecord, type ViewActor } from './saved-views.ts';

const uuid = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-${String(n).padStart(12, '0')}` as Uuid;

const staff = (user: number, ...permissions: Permission[]): ViewActor => ({
  userId: uuid(user),
  may: (permission) => permissions.includes(permission),
});
const ADA = staff(1, 'products:read');
const BOB = staff(2, 'products:read');
const LEAD = staff(3, 'products:read', 'store:manage');
const VIEW = { list: 'products', name: 'Drafts', query: { status: 'draft' } } as const;

let views: SavedViews;

beforeEach(() => {
  const stored = new Map<Uuid, SavedViewRecord>();
  let next = 100;
  views = new SavedViews({
    clock: manualClock('2026-12-29T10:00:00.000Z'),
    ids: { next: () => uuid(next++) },
    views: () => ({
      list: (list) => Promise.resolve([...stored.values()].filter((view) => view.list === list)),
      find: (id) => Promise.resolve(stored.get(id) ?? null),
      lock: () => Promise.resolve(),
      insert: (view) => Promise.resolve(void stored.set(view.id, view)),
      remove: (id) => Promise.resolve(void stored.delete(id)),
    }),
  });
});

async function saved(actor = ADA, name: string = VIEW.name): Promise<Uuid> {
  const view = await views.save(actor, { ...VIEW, name });
  if (!view.ok) throw new Error(view.error.message);
  return view.value.id;
}

describe('saved views (P8.7.5)', () => {
  it('are seen by whoever may see the list, and by nobody else', async () => {
    await saved();
    expect(await views.list(BOB, 'products')).toMatchObject({
      ok: true,
      value: [{ ...VIEW, deletable: false }],
    });
    expect(await views.list(ADA, 'products')).toMatchObject({ value: [{ deletable: true }] });
    expect(await views.list(ADA, 'orders')).toMatchObject({ error: { code: 'forbidden' } });
    expect(await views.save(ADA, { ...VIEW, list: 'orders' })).toMatchObject({
      error: { code: 'forbidden' },
    });
  });

  it('have one name each, case aside, and an end', async () => {
    await saved();
    expect(await views.save(BOB, { ...VIEW, name: 'DRAFTS' })).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'name_taken' } },
    });
    for (let count = 1; count < 30; count += 1) await saved(ADA, `View ${String(count)}`);
    expect(await views.save(ADA, { ...VIEW, name: 'One more' })).toMatchObject({
      error: { meta: { reason: 'saved_view_limit' } },
    });
  });

  it('are deleted by the person who saved them, or who manages the store', async () => {
    const [first, second] = [await saved(), await saved(ADA, 'Second')];
    expect(await views.delete(BOB, first)).toMatchObject({ error: { code: 'forbidden' } });
    expect(await views.delete(staff(4), first)).toMatchObject({ error: { code: 'not_found' } });
    expect(await views.delete(ADA, first)).toMatchObject({ ok: true });
    expect(await views.delete(LEAD, second)).toMatchObject({ ok: true });
    expect(await views.delete(ADA, first)).toMatchObject({ error: { code: 'not_found' } });
  });
});
