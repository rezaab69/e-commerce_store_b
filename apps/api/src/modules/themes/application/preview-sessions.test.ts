import { parseKeyRing, verifyToken } from '@sb/contracts/signed-token';
import { decodeTypeId, ID_PREFIXES, manualClock, type Uuid } from '@sb/core';
import { expect, it } from 'vitest';

import { createThemesTestbed } from '../test-support/testbed.ts';
import { PreviewSessions } from './preview-sessions.ts';
import { PREVIEW_TOKEN } from './preview-token.ts';

const KEYS = parseKeyRing(`test:${'ab'.repeat(32)}`);
const STORE = '018f0000-0000-7000-8000-000000000001' as Uuid;
const USER = '018f0000-0000-7000-8000-000000000002' as Uuid;

it('opens one theme of the library for an hour, and no working copy (P5.1.3)', async () => {
  const bed = createThemesTestbed();
  await bed.useCases.provisionDefault();
  const [published] = await bed.useCases.list(null, 10);
  if (published === undefined) throw new Error('No theme');
  const { id } = published.instance;
  const clock = manualClock(new Date('2027-01-04T10:00:00.900Z'));
  const sessions = new PreviewSessions({ themes: () => bed.themes, clock, keys: KEYS });

  const session = await sessions.create(id, { storeId: STORE, userId: USER });
  if (!session.ok) throw new Error('No session');
  expect(session.value.expiresAt.toISOString()).toBe('2027-01-04T11:00:00.000Z');
  const read = (at: string) => verifyToken(PREVIEW_TOKEN, KEYS, session.value.token, new Date(at));
  expect(
    decodeTypeId(ID_PREFIXES.themeInstance, read('2027-01-04T10:59:59Z')?.themeId ?? ''),
  ).toEqual({ ok: true, value: id });
  expect(read('2027-01-04T11:00:00Z')).toBeNull();

  await bed.useCases.replaceSettings(id, 1, { colorAccent: '#ff0000' });
  const copy = [...bed.themes.instances.keys()].find((key) => key !== id) ?? USER;
  for (const unknown of [copy, USER]) {
    expect(await sessions.create(unknown, { storeId: STORE, userId: USER })).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  }
});
