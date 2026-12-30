// What the apps of a store add to its pages (P8.6.1, P8.6.2; ADR-030).
import type { AppExtension } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  type AppsBed,
  appsBed,
  MANAGER,
  OTHER_ORGANIZATION,
  STORE,
  userWith,
} from '../test-support/apps-testbed.ts';
import type { AppRecord } from './app-ports.ts';

const extension = (kind: AppExtension['kind'], handle: string): AppExtension => ({
  kind,
  handle,
  name: `The ${handle}`,
  url: `https://loyalty.example.com/${handle}`,
  consent: kind === 'pixel' ? 'marketing' : 'none',
});
const GUIDE = extension('block', 'size-guide');
const CHAT = extension('embed', 'chat');
const PIXEL = extension('pixel', 'measure');
const ALL = [GUIDE, CHAT, PIXEL];

let bed: AppsBed;
beforeEach(() => {
  bed = appsBed();
});

async function installed(extensions = ALL): Promise<{ app: AppRecord; id: Uuid }> {
  const { app } = await bed.register({ extensions });
  await bed.trade(app, await bed.code(app));
  const [installation] = await bed.deps.installations().list();
  if (installation === undefined) throw new Error('It was not installed');
  return { app, id: installation.id };
}

const shown = async () => (await bed.extensions.shown()).map(({ handle }) => handle);

async function change(app: AppRecord, extensions: readonly AppExtension[]): Promise<AppRecord> {
  const changed = await bed.apps.update(MANAGER, app.id, { extensions });
  if (!changed.ok) throw new Error(changed.error.message);
  return changed.value;
}

describe('what an app adds to a store', () => {
  it('is blocks alone until somebody switches on the rest', async () => {
    const { app, id } = await installed();
    await expect(shown()).resolves.toEqual(['size-guide']);
    const switched = await bed.extensions.activate(id, ['measure', 'chat']);
    expect(switched).toEqual({ ok: true, value: { appId: app.id, active: ['chat', 'measure'] } });
    await expect(shown()).resolves.toEqual(['size-guide', 'chat', 'measure']);
    expect(bed.events.at(-1)?.type).toBe('app.extensions_changed');
    await bed.extensions.activate(id, []);
    await expect(shown()).resolves.toEqual(['size-guide']);
  });

  it('names the app, whose blocks templates name', async () => {
    const { app } = await installed([GUIDE]);
    await expect(bed.extensions.shown()).resolves.toEqual([{ ...GUIDE, appId: app.id }]);
  });

  it('switches on nothing that is a block or not the app’s', async () => {
    const { id } = await installed();
    for (const wrong of ['size-guide', 'other']) {
      await expect(bed.extensions.activate(id, [wrong])).resolves.toMatchObject({ ok: false });
    }
    await expect(shown()).resolves.toEqual(['size-guide']);
  });

  it('answers nothing for an app that is not there', async () => {
    const { app, id } = await installed();
    await bed.apps.delete(MANAGER, app.id);
    await expect(bed.extensions.activate(id, [])).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    await expect(shown()).resolves.toEqual([]);
    await expect(bed.extensions.activate(app.id, [])).resolves.toMatchObject({ ok: false });
  });

  it('asks the registry for nothing while no app of the store adds anything', async () => {
    await installed([]);
    await expect(shown()).resolves.toEqual([]);
  });
});

describe('what a store agreed to', () => {
  it('stays as it was when the app takes another address, until the store agrees again', async () => {
    const { app, id } = await installed();
    await bed.extensions.activate(id, ['chat']);
    const moved = { ...GUIDE, url: 'https://elsewhere.example.com/guide' };
    const added = extension('embed', 'banner');
    const changed = await change(app, [moved, CHAT, added]);
    const urls = async () => (await bed.extensions.shown()).map(({ url }) => url);
    await expect(urls()).resolves.toEqual([GUIDE.url, CHAT.url]);
    await bed.trade(changed, await bed.code(changed));
    // What was on stays on, and what is new is off.
    await expect(urls()).resolves.toEqual([moved.url, CHAT.url]);
    await expect(bed.extensions.activate(id, ['banner'])).resolves.toMatchObject({ ok: true });
  });

  it('is gone from the store once the app no longer declares it', async () => {
    const { app, id } = await installed();
    await bed.extensions.activate(id, ['chat']);
    await change(app, [GUIDE]);
    await expect(shown()).resolves.toEqual(['size-guide']);
  });

  it('is off again when it became something else', async () => {
    const { app, id } = await installed();
    await bed.extensions.activate(id, ['chat']);
    const changed = await change(app, [{ ...PIXEL, handle: 'chat' }]);
    await bed.trade(changed, await bed.code(changed));
    await expect(shown()).resolves.toEqual([]);
  });

  it('is what was reviewed, in stores of others', async () => {
    bed.partners.add(MANAGER.organizationId);
    const { app } = await bed.register({ storeId: null, extensions: [GUIDE] });
    await bed.list(app);
    const changed = await change(app, [{ ...GUIDE, url: 'https://elsewhere.example.com/' }, CHAT]);
    const offered = async (organizationId: Uuid) => {
      bed.records.apps.set(app.id, { ...changed, organizationId });
      const request = bed.request(app);
      const consent = await bed.consents.consent(STORE, userWith('apps:manage'), request);
      return consent.ok ? consent.value.extensions.map(({ url }) => url) : null;
    };
    await expect(offered(OTHER_ORGANIZATION)).resolves.toEqual([GUIDE.url]);
    await expect(offered(MANAGER.organizationId)).resolves.toEqual([
      'https://elsewhere.example.com/',
      CHAT.url,
    ]);
  });
});
