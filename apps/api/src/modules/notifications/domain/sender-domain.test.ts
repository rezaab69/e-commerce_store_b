import { describe, expect, it } from 'vitest';

import {
  afterLook,
  dkimRecord,
  dmarcRecord,
  GIVES_UP_AFTER_MS,
  GRACE_MS,
  keySeen,
  nextLookIn,
  senderAddress,
  type SenderState,
} from './sender-domain.ts';

const NOW = new Date('2026-12-27T10:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);
const PLATFORM = ['stores.example', 'platform.example'];
const NEW: SenderState = {
  status: 'pending',
  problem: null,
  failingSince: null,
  verifiedAt: null,
  requestedAt: NOW,
  lastCheckedAt: null,
};
const VERIFIED = afterLook(NEW, 'found', NOW);

const codeOf = (input: string) => {
  const result = senderAddress(input, PLATFORM);
  return result.ok ? null : result.error.issues[0]?.code;
};

describe('a store’s own sender address (P7.8.4, NTF-003)', () => {
  it('takes an address at a domain of the merchant', () => {
    expect(senderAddress(' Hello@Brand.com ', PLATFORM)).toEqual({
      ok: true,
      value: { address: 'hello@brand.com', domain: 'brand.com' },
    });
    expect(senderAddress('no-reply@mail.brand.ir', PLATFORM).ok).toBe(true);
  });

  it.each([
    '',
    'brand.com',
    'a@b',
    'a@@brand.com',
    'a..b@brand.com',
    '"a b"@brand.com',
    'a@brand.com\r\nBcc: x@evil.example',
    'a@1.2.3.4',
    'سلام@brand.com',
  ])('refuses %j, which is no address', (input) => {
    expect(codeOf(input)).toBe('invalid_address');
  });

  it('refuses mailboxes for everybody, and the platform’s own domains', () => {
    expect(codeOf('shop@gmail.com')).toBe('mailbox_provider');
    expect(codeOf('shop@platform.example')).toBe('address_not_allowed');
    expect(codeOf('shop@lamps.stores.example')).toBe('address_not_allowed');
    expect(codeOf('shop@notplatform.example')).toBeNull();
  });

  it('asks for one record, and recognizes it however it is written', () => {
    const sender = { domain: 'brand.com', selector: 'sb1', publicKey: 'QUJD' };
    expect(dkimRecord(sender)).toEqual({
      name: 'sb1._domainkey.brand.com',
      value: 'v=DKIM1; k=rsa; p=QUJD',
    });
    expect(dmarcRecord('brand.com').name).toBe('_dmarc.brand.com');
    expect(keySeen(['v=DKIM1;k=rsa;p=QU JD;'], 'QUJD')).toBe('found');
    expect(keySeen(['v=DKIM1; k=rsa; p=OTHER'], 'QUJD')).toBe('mismatch');
    expect(keySeen(['google-site-verification=1'], 'QUJD')).toBe('missing');
    expect(keySeen([], 'QUJD')).toBe('missing');
    expect(keySeen(null, 'QUJD')).toBe('unknown');
  });
});

describe('what a look at DNS makes of it', () => {
  it('waits, then is verified', () => {
    const waiting = afterLook(NEW, 'missing', later(60_000));
    expect(waiting).toMatchObject({ status: 'pending', problem: 'missing' });
    expect(afterLook(waiting, 'found', later(120_000))).toMatchObject({
      status: 'verified',
      problem: null,
      verifiedAt: later(120_000),
    });
  });

  it('gives up when the record never comes', () => {
    expect(afterLook(NEW, 'missing', later(GIVES_UP_AFTER_MS - 1)).status).toBe('pending');
    expect(afterLook(NEW, 'mismatch', later(GIVES_UP_AFTER_MS)).status).toBe('failed');
  });

  it('keeps sending from a domain whose record is gone for a moment, and not for longer', () => {
    const gone = afterLook(VERIFIED, 'missing', later(1));
    expect(gone).toMatchObject({ status: 'verified', problem: 'missing', failingSince: later(1) });
    expect(afterLook(gone, 'found', later(2))).toMatchObject({ problem: null, failingSince: null });
    expect(afterLook(gone, 'missing', later(1 + GRACE_MS)).status).toBe('failed');
  });

  it('concludes nothing from a DNS server that does not answer', () => {
    const gone = afterLook(VERIFIED, 'missing', later(1));
    expect(afterLook(VERIFIED, 'unknown', later(GRACE_MS * 2)).status).toBe('verified');
    expect(afterLook(gone, 'unknown', later(GRACE_MS * 2)).status).toBe('verified');
    expect(afterLook(NEW, 'unknown', later(1)).problem).toBe('dns_unavailable');
  });

  it('looks often at first, and leaves the rest to the night', () => {
    expect(nextLookIn(NEW, later(60_000))).toBe(60_000);
    expect(nextLookIn(NEW, later(2 * 3_600_000))).toBe(15 * 60_000);
    expect(nextLookIn(NEW, later(3 * 86_400_000))).toBe(3_600_000);
    expect(nextLookIn(VERIFIED, NOW)).toBeNull();
    expect(nextLookIn(afterLook(VERIFIED, 'missing', NOW), NOW)).toBe(3_600_000);
    expect(nextLookIn({ ...NEW, status: 'failed' }, NOW)).toBeNull();
  });
});
