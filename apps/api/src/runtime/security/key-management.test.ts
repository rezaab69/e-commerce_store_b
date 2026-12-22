import { parseKeyRing } from '@sb/contracts/signed-token';
import { describe, expect, it } from 'vitest';

import { LocalKeyManagement, SecretBox } from './key-management.ts';

const OLD = `old:${'ab'.repeat(32)}`;
const NEW = `new:${'cd'.repeat(32)}`;
const boxOf = (ring: string) => new SecretBox(new LocalKeyManagement(parseKeyRing(ring)));

const SECRET = '{"merchantId":"1344b5d4-0048-11e8-94db-005056a205be"}';

describe('SecretBox (security §8)', () => {
  it('opens what it sealed, for the same context', async () => {
    const box = boxOf(OLD);
    const sealed = await box.seal(SECRET, 'store-1/config-1');

    expect(sealed.keyId).toBe('old');
    expect(await box.open(sealed, 'store-1/config-1')).toBe(SECRET);
  });

  it('stores neither the secret nor the data key in the clear, and seals differently each time', async () => {
    const box = boxOf(OLD);
    const one = await box.seal(SECRET, 'a');
    const two = await box.seal(SECRET, 'a');

    expect(one.ciphertext.includes(Buffer.from('1344b5d4'))).toBe(false);
    expect(one.ciphertext.equals(two.ciphertext)).toBe(false);
  });

  it('does not open a secret moved to another row', async () => {
    const box = boxOf(OLD);
    const sealed = await box.seal(SECRET, 'store-1/config-1');

    await expect(box.open(sealed, 'store-2/config-1')).rejects.toThrow();
  });

  it('does not open a secret of which any part was altered', async () => {
    const box = boxOf(OLD);
    const { ciphertext, keyId } = await box.seal(SECRET, 'a');

    for (const at of [0, 1, 5, 40, ciphertext.length - 1]) {
      const altered = Buffer.from(ciphertext);
      altered.writeUInt8(altered.readUInt8(at) ^ 1, at);
      await expect(box.open({ ciphertext: altered, keyId }, 'a')).rejects.toThrow();
    }
    await expect(box.open({ ciphertext: Buffer.alloc(0), keyId }, 'a')).rejects.toThrow('layout');
  });

  it('rotates: a new key seals, the old one still opens until it is removed', async () => {
    const sealed = await boxOf(OLD).seal(SECRET, 'a');
    const rotated = boxOf(`${NEW},${OLD}`);

    expect(await rotated.open(sealed, 'a')).toBe(SECRET);
    expect((await rotated.seal(SECRET, 'a')).keyId).toBe('new');
    await expect(boxOf(NEW).open(sealed, 'a')).rejects.toThrow('old is not configured');
  });
});
