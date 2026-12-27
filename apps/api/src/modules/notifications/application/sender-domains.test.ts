// A store's own sender address (P7.8.4), over memory: what is kept and made anew, and what a look at
// DNS leads to.
import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { dkimRecord, dmarcRecord, GRACE_MS } from '../domain/sender-domain.ts';
import {
  LookAtSenderDomain,
  type SealedKey,
  type SenderDomain,
  type SenderDomainRepository,
  SenderDomains,
} from './sender-domains.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
const NOW = '2026-12-27T10:00:00.000Z';

function setup() {
  const clock = manualClock(NOW);
  let kept: { sender: SenderDomain; key: SealedKey } | null = null;
  let made = 0;
  const looks: Uuid[] = [];
  const dns = new Map<string, readonly string[] | null>();
  const repository: SenderDomainRepository = {
    current: () => Promise.resolve(kept?.sender ?? null),
    privateKey: () => Promise.resolve(kept?.key ?? null),
    insert: (sender, key) => {
      kept = { sender, key };
      return Promise.resolve();
    },
    save: (sender) => {
      if (kept !== null) kept = { ...kept, sender };
      return Promise.resolve();
    },
    delete: () => {
      kept = null;
      return Promise.resolve();
    },
  };
  const senders = new SenderDomains({
    clock,
    ids: {
      next: () => {
        made += 1;
        return `0193a9c4-1a2b-7c3d-8e4f-${String(made).padStart(12, '0')}` as Uuid;
      },
    },
    senders: () => repository,
    vault: {
      seal: (store, id, key) =>
        Promise.resolve({ ciphertext: Buffer.from(`${store}/${id}/${key}`), keyId: 'k1' }),
      open: () => Promise.reject(new Error('Only the worker opens it')),
    },
    makeKeys: () =>
      Promise.resolve({ publicKey: `public${String(made)}`, privateKey: `private${String(made)}` }),
    requestLook: (id) => {
      looks.push(id);
      return Promise.resolve();
    },
    platformDomains: ['platform.example'],
  });
  let open = false;
  const look = new LookAtSenderDomain({
    clock,
    senders: () => repository,
    records: (name) => {
      // No transaction stays open while DNS is asked.
      expect(open).toBe(false);
      const found = dns.get(name);
      return Promise.resolve(found === undefined ? [] : found);
    },
  });
  const inStore = async <T>(fn: () => Promise<T>): Promise<T> => {
    open = true;
    try {
      return await fn();
    } finally {
      open = false;
    }
  };
  return {
    clock,
    dns,
    looks,
    senders,
    kept: () => kept,
    look: (id?: Uuid) => look.run(inStore, id),
    set: async (address: string): Promise<SenderDomain> => {
      const result = await senders.set(STORE, address);
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    },
  };
}

describe('choosing the address', () => {
  it('makes a key for the domain, seals the private half and asks for a look', async () => {
    const { kept, looks, set } = setup();
    const sender = await set(' Hello@Brand.com ');
    expect(sender).toMatchObject({
      address: 'hello@brand.com',
      domain: 'brand.com',
      status: 'pending',
      publicKey: 'public1',
    });
    expect(sender.selector).toBe('sb000000000001');
    expect(kept()?.key.ciphertext.toString()).toBe(`${STORE}/${sender.id}/private1`);
    expect(looks).toEqual([sender.id]);
  });

  it('keeps what was proven for another address at the domain, and nothing for another domain', async () => {
    const { dns, look, looks, set } = setup();
    const first = await set('hello@brand.com');
    dns.set(dkimRecord(first).name, [dkimRecord(first).value]);
    await look(first.id);

    expect(await set('shop@brand.com')).toMatchObject({
      id: first.id,
      address: 'shop@brand.com',
      status: 'verified',
    });
    expect(looks).toHaveLength(1);

    const other = await set('shop@other.com');
    expect(other).toMatchObject({ status: 'pending', publicKey: 'public2' });
    expect(other.selector).not.toBe(first.selector);
  });

  it('refuses an address that is not theirs', async () => {
    const { senders } = setup();
    for (const address of ['ada@gmail.com', 'ada@mail.platform.example', 'ada']) {
      expect((await senders.set(STORE, address)).ok).toBe(false);
    }
    expect(await senders.current()).toBeNull();
  });
});

describe('looking for the record', () => {
  it('looks again within a minute until the record is there', async () => {
    const { dns, look, senders, set } = setup();
    const sender = await set('hello@brand.com');
    expect(await look(sender.id)).toEqual({ status: 'pending', next: 60_000 });
    expect(await senders.current()).toMatchObject({ problem: 'missing', hasDmarc: false });

    dns.set(dkimRecord(sender).name, [dkimRecord(sender).value]);
    dns.set(dmarcRecord('brand.com').name, ['v=DMARC1; p=reject']);
    expect(await look(sender.id)).toEqual({ status: 'verified', next: null });
    expect(await senders.current()).toMatchObject({ problem: null, hasDmarc: true });
  });

  it('stops for an address that was replaced or removed', async () => {
    const { look, senders, set } = setup();
    const first = await set('hello@brand.com');
    await set('hello@other.com');
    expect(await look(first.id)).toEqual({ status: 'gone', next: null });
    await senders.remove();
    expect(await look()).toEqual({ status: 'gone', next: null });
  });

  it('gives up an address whose record is gone for hours, until it is asked for again', async () => {
    const { clock, dns, look, looks, senders, set } = setup();
    const sender = await set('hello@brand.com');
    dns.set(dkimRecord(sender).name, [dkimRecord(sender).value]);
    await look(sender.id);
    expect((await senders.check()).ok).toBe(false);

    dns.clear();
    expect((await look()).status).toBe('verified');
    clock.advance(GRACE_MS);
    expect((await look()).status).toBe('failed');

    const asked = await senders.check();
    expect(asked.ok && asked.value.status).toBe('pending');
    expect(looks).toHaveLength(2);
  });

  it('does not take silence for an answer', async () => {
    const { clock, dns, look, set } = setup();
    const sender = await set('hello@brand.com');
    dns.set(dkimRecord(sender).name, [dkimRecord(sender).value]);
    await look(sender.id);
    dns.set(dkimRecord(sender).name, null);
    clock.advance(2 * GRACE_MS);
    expect((await look()).status).toBe('verified');
  });
});

describe('without an address', () => {
  it('has nothing to look for, and removing it changes nothing', async () => {
    const { senders } = setup();
    expect((await senders.check()).ok).toBe(false);
    expect(await senders.remove()).toBeNull();
  });
});
