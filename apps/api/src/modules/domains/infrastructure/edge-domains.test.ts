import { describe, expect, it, vi } from 'vitest';

import { type DnsQueries, EdgeDomains } from './edge-domains.ts';

const EDGE = 'shops.net';

/** Records by name; a name that is not there does not exist, and `null` is no answer. */
function dns(records: Record<string, string[] | null>): DnsQueries {
  const answer = (name: string) => {
    const found = records[name];
    if (found === null) {
      return Promise.reject(Object.assign(new Error('x'), { code: 'ETIMEOUT' }));
    }
    return found === undefined
      ? Promise.reject(Object.assign(new Error('x'), { code: 'ENOTFOUND' }))
      : Promise.resolve(found);
  };
  return {
    resolveTxt: (name: string) =>
      answer(name).then((found) => found.map((text) => text.split('|'))),
    resolve4: ((name: string) => answer(name)) as DnsQueries['resolve4'],
    resolve6: ((name: string) => answer(`6:${name}`)) as DnsQueries['resolve6'],
  };
}

const TXT = '_storebuilder.www.brand.com';
const VALUE = 'storebuilder-verification=secret';

describe('the platform’s own edge (P5.7.1)', () => {
  it.each([
    ['proven', { [TXT]: ['v=other', VALUE] }],
    ['proven', { [TXT]: ['storebuilder-|verification=secret'] }],
    ['mismatch', { [TXT]: ['storebuilder-verification=another'] }],
    ['missing', {}],
    ['unknown', { [TXT]: null }],
  ])('finds the proof of ownership %s', async (expected, records) => {
    const edge = new EdgeDomains(EDGE, dns(records), vi.fn());
    expect(await edge.ownership('www.brand.com', 'secret')).toBe(expected);
  });

  it('names where records lead, for a name and for a domain itself', async () => {
    const records = { [EDGE]: ['203.0.113.7'], [`6:${EDGE}`]: ['2001:db8::7'] };
    expect(await new EdgeDomains(EDGE, dns(records), vi.fn()).edge()).toEqual({
      hostname: EDGE,
      addresses: ['203.0.113.7', '2001:db8::7'],
    });
  });

  it('asks its own address for the certificate, once the domain leads there alone', async () => {
    const probe = vi.fn(() => Promise.resolve('active' as const));
    const own = { [EDGE]: ['203.0.113.7'] };
    const inspect = (records: Record<string, string[] | null>) =>
      new EdgeDomains(EDGE, dns({ ...own, ...records }), probe).inspect('www.brand.com');

    expect(await inspect({})).toEqual({ routed: false, certificate: 'pending' });
    expect(await inspect({ 'www.brand.com': ['198.51.100.1'] })).toMatchObject({ routed: false });
    expect(await inspect({ 'www.brand.com': ['203.0.113.7', '198.51.100.1'] })).toMatchObject({
      routed: false,
    });
    expect(await inspect({ 'www.brand.com': null })).toMatchObject({ routed: null });
    expect(await inspect({ 'www.brand.com': ['203.0.113.7'], [EDGE]: null })).toMatchObject({
      routed: null,
    });
    expect(probe).not.toHaveBeenCalled();
    expect(await inspect({ 'www.brand.com': ['203.0.113.7'] })).toEqual({
      routed: true,
      certificate: 'active',
    });
    expect(probe).toHaveBeenCalledExactlyOnceWith('203.0.113.7', 'www.brand.com');
  });
});
