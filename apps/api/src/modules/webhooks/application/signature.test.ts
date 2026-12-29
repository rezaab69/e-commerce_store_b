import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { signatureHeader } from './signature.ts';

const AT = new Date('2026-12-28T10:00:00.987Z');
const BODY = '{"type":"order.placed"}';

describe('signatureHeader (API design §11.3)', () => {
  it('signs the whole second and the body with the secret', () => {
    const expected = createHmac('sha256', 'whsec_one').update(`1798452000.${BODY}`).digest('hex');

    expect(signatureHeader(['whsec_one'], AT, BODY)).toBe(`t=1798452000,v1=${expected}`);
  });

  it('has a signature for each secret while one takes over from the other', () => {
    const [, first, second] = signatureHeader(['whsec_new', 'whsec_old'], AT, BODY).split(',');

    expect(`t=1798452000,${String(first)}`).toBe(signatureHeader(['whsec_new'], AT, BODY));
    expect(`t=1798452000,${String(second)}`).toBe(signatureHeader(['whsec_old'], AT, BODY));
  });
});
