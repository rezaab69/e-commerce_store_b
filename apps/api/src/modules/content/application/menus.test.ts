import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { MenuItemNode } from '../domain/menus.ts';
import { createMenuTestbed } from '../test-support/testbed.ts';
import { DEFAULT_MENUS } from './menus.ts';

const PRODUCT = '0193b6d4-0000-7000-8000-000000000001' as Uuid;

function item(title: string, items: MenuItemNode[] = []): MenuItemNode {
  return { title, link: { type: 'home' }, items };
}

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(`Expected success: ${JSON.stringify(result.error)}`);
  return result.value;
}

describe('creating a menu', () => {
  it('stores its items in order and records menu.created', async () => {
    const { useCases, events } = createMenuTestbed();

    const menu = value(
      await useCases.create({
        title: 'Main menu',
        items: [
          item('Shop', [{ title: 'Lamp', link: { type: 'product', id: PRODUCT }, items: [] }]),
          item('About'),
        ],
      }),
    );

    expect(menu.handle).toBe('main-menu');
    expect(menu.version).toBe(1);
    expect(menu.items.map(({ title }) => title)).toEqual(['Shop', 'About']);
    expect(menu.items[0]?.items[0]?.link).toEqual({ type: 'product', id: PRODUCT });
    expect(events).toEqual([{ kind: 'created', id: menu.id, handle: 'main-menu' }]);
  });

  it('numbers a handle made from a title that another menu has, and refuses a taken one', async () => {
    const { useCases } = createMenuTestbed();
    value(await useCases.create({ title: 'Footer', items: [] }));

    expect(value(await useCases.create({ title: 'Footer', items: [] })).handle).toBe('footer-2');
    const taken = await useCases.create({ title: 'Other', handle: 'footer', items: [] });
    expect(taken.ok ? null : taken.error.code).toBe('conflict');
  });

  it('tries the next number when another request took the handle meanwhile', async () => {
    const { useCases, menus } = createMenuTestbed();
    menus.takenOnWrite.add('news');

    expect(value(await useCases.create({ title: 'News', items: [] })).handle).toBe('news');
  });

  it('refuses items deeper than three levels, by their path', async () => {
    const { useCases, events } = createMenuTestbed();

    const result = await useCases.create({
      title: 'Deep',
      items: [item('A', [item('B', [item('C', [item('D')])])])],
    });

    expect(result.ok ? null : result.error.issues).toEqual([
      expect.objectContaining({ path: 'items[0].items[0].items[0].items', code: 'too_deep' }),
    ]);
    expect(events).toEqual([]);
  });

  it('refuses a store’s 51st menu', async () => {
    const { useCases } = createMenuTestbed();
    for (let index = 0; index < 50; index += 1) {
      value(await useCases.create({ title: `Menu ${String(index)}`, items: [] }));
    }

    const result = await useCases.create({ title: 'One more', items: [] });
    expect(result.ok ? null : result.error.code).toBe('conflict');
  });
});

describe('replacing a menu', () => {
  it('replaces every item at the version read, and records menu.updated', async () => {
    const { useCases, events } = createMenuTestbed();
    const menu = value(await useCases.create({ title: 'Main', items: [item('Old')] }));

    const change = value(
      await useCases.replace(menu.id, 1, {
        title: 'Main menu',
        handle: 'main',
        items: [item('New', [item('Child')])],
      }),
    );

    expect(change.kind).toBe('changed');
    if (change.kind !== 'changed') return;
    expect(change.menu).toMatchObject({ title: 'Main menu', handle: 'main', version: 2 });
    expect(change.menu.items.map(({ title }) => title)).toEqual(['New']);
    expect(events.at(-1)).toEqual({ kind: 'updated', id: menu.id, handle: 'main' });
  });

  it('answers a conflict with the current menu at another version, and changes nothing', async () => {
    const { useCases, events } = createMenuTestbed();
    const menu = value(await useCases.create({ title: 'Main', items: [] }));

    const change = value(
      await useCases.replace(menu.id, 7, { title: 'X', handle: 'x', items: [] }),
    );

    expect(change).toEqual({ kind: 'conflict', current: menu });
    expect(events).toHaveLength(1);
  });

  it('refuses a handle another menu has', async () => {
    const { useCases } = createMenuTestbed();
    value(await useCases.create({ title: 'Footer', items: [] }));
    const menu = value(await useCases.create({ title: 'Main', items: [] }));

    const result = await useCases.replace(menu.id, 1, {
      title: 'Main',
      handle: 'footer',
      items: [],
    });
    expect(result.ok ? null : result.error.issues[0]?.path).toBe('handle');
  });

  it('answers not found for a menu that does not exist', async () => {
    const { useCases } = createMenuTestbed();
    const missing = '0193b6d4-0000-7000-8000-00000000ffff' as Uuid;

    const result = await useCases.replace(missing, 1, { title: 'X', handle: 'x', items: [] });
    expect(result.ok ? null : result.error.code).toBe('not_found');
  });
});

describe('a menu changed or deleted by another request meanwhile', () => {
  it('answers a replace with a conflict holding the menu as it is now', async () => {
    const { useCases, menus, events } = createMenuTestbed();
    const menu = value(await useCases.create({ title: 'Main', items: [] }));
    menus.meanwhile = () => {
      const stored = menus.rows.get(menu.id);
      if (stored) menus.rows.set(menu.id, { ...stored, title: 'Theirs', version: 2 });
    };

    const change = value(
      await useCases.replace(menu.id, 1, { title: 'Mine', handle: 'main', items: [] }),
    );

    expect(change).toMatchObject({ kind: 'conflict', current: { title: 'Theirs', version: 2 } });
    expect(events).toHaveLength(1);
  });

  it('answers a replace or a delete with not found once it is gone', async () => {
    const { useCases, menus } = createMenuTestbed();
    const menu = value(await useCases.create({ title: 'Main', items: [] }));

    menus.meanwhile = () => menus.rows.delete(menu.id);
    const replaced = await useCases.replace(menu.id, 1, { title: 'X', handle: 'x', items: [] });
    expect(replaced.ok ? null : replaced.error.code).toBe('not_found');

    const again = value(await useCases.create({ title: 'Footer', items: [] }));
    menus.meanwhile = () => menus.rows.delete(again.id);
    const deleted = await useCases.delete(again.id, 1);
    expect(deleted.ok ? null : deleted.error.code).toBe('not_found');
  });

  it('answers a delete with a conflict when the menu changed', async () => {
    const { useCases, menus, events } = createMenuTestbed();
    const menu = value(await useCases.create({ title: 'Main', items: [] }));
    menus.meanwhile = () => {
      const stored = menus.rows.get(menu.id);
      if (stored) menus.rows.set(menu.id, { ...stored, version: 2 });
    };

    expect(value(await useCases.delete(menu.id, 1))).toMatchObject({
      kind: 'conflict',
      current: { version: 2 },
    });
    expect(events.map(({ kind }) => kind)).toEqual(['created']);
  });

  it('refuses a replace whose items are too deep, before writing', async () => {
    const { useCases } = createMenuTestbed();
    const menu = value(await useCases.create({ title: 'Main', items: [] }));

    const result = await useCases.replace(menu.id, 1, {
      title: 'Main',
      handle: 'main',
      items: [item('A', [item('B', [item('C', [item('D')])])])],
    });
    expect(result.ok ? null : result.error.code).toBe('validation_error');
    expect(value(await useCases.get(menu.id)).version).toBe(1);
  });

  it('refuses a missing menu for get and delete', async () => {
    const { useCases } = createMenuTestbed();
    const missing = '0193b6d4-0000-7000-8000-00000000ffff' as Uuid;
    expect((await useCases.get(missing)).ok).toBe(false);
    const deleted = await useCases.delete(missing, 1);
    expect(deleted.ok ? null : deleted.error.code).toBe('not_found');
  });
});

describe('deleting a menu', () => {
  it('deletes it at the version read and records menu.deleted', async () => {
    const { useCases, events } = createMenuTestbed();
    const menu = value(await useCases.create({ title: 'Main', items: [item('Home')] }));

    expect(value(await useCases.delete(menu.id, 1))).toEqual({ kind: 'deleted' });
    expect(events.at(-1)).toEqual({ kind: 'deleted', id: menu.id, handle: 'main' });
    expect((await useCases.get(menu.id)).ok).toBe(false);
  });

  it('answers a conflict at another version', async () => {
    const { useCases } = createMenuTestbed();
    const menu = value(await useCases.create({ title: 'Main', items: [] }));

    expect(value(await useCases.delete(menu.id, 2)).kind).toBe('conflict');
  });
});

describe('the default menus', () => {
  it('are main-menu and footer, created once', async () => {
    const { useCases, shown, events } = createMenuTestbed();

    await useCases.provisionDefaults();
    await useCases.provisionDefaults();

    expect(DEFAULT_MENUS.map(({ handle }) => handle)).toEqual(['main-menu', 'footer']);
    expect(events.map(({ kind, handle }) => [kind, handle])).toEqual([
      ['created', 'main-menu'],
      ['created', 'footer'],
    ]);
    const main = await shown.menu({ handle: 'Main-Menu' });
    expect(main?.items.map(({ title, link }) => [title, link.type])).toEqual([
      ['Home', 'home'],
      ['Catalog', 'collections'],
    ]);
  });

  it('leave a menu the store already has alone', async () => {
    const { useCases, events } = createMenuTestbed();
    value(await useCases.create({ title: 'Mine', handle: 'footer', items: [] }));

    await useCases.provisionDefaults();

    expect(events.map(({ handle }) => handle)).toEqual(['footer', 'main-menu']);
  });
});

describe('listing menus', () => {
  it('orders them by title and pages after the last one', async () => {
    const { useCases } = createMenuTestbed();
    for (const title of ['Zeta', 'Alpha', 'Mid'])
      value(await useCases.create({ title, items: [item('A', [item('B')])] }));

    const first = await useCases.list({ limit: 2, after: null });
    expect(first.map(({ title, itemCount }) => [title, itemCount])).toEqual([
      ['Alpha', 2],
      ['Mid', 2],
    ]);
    const last = first.at(-1);
    const rest = await useCases.list({
      limit: 2,
      after: last === undefined ? null : { title: last.title, id: last.id },
    });
    expect(rest.map(({ title }) => title)).toEqual(['Zeta']);
  });
});
