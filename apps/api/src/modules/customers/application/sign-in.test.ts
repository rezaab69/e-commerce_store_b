import { describe, expect, it } from 'vitest';

import { CODE_ATTEMPTS, CODE_LIFETIME_MS, SESSION_LIFETIME_MS } from '../domain/sign-in.ts';
import { customerTestbed } from '../test-support/testbed.ts';

const EMAIL = 'ada@example.test';
const ORIGIN = { ip: null, userAgent: null };
const REFUSED = { ok: false, error: { issues: [{ code: 'invalid_code' }] } };

type Bed = ReturnType<typeof customerTestbed>;

/** Asks for a code and answers the one the worker sent, if any. */
async function codeFor({ signIn, requested }: Bed, email = EMAIL): Promise<string | null> {
  await signIn.requestCode(email);
  return (await signIn.issueCode(requested.at(-1)!))?.code ?? null;
}

async function signedIn(bed: Bed) {
  const code = await codeFor(bed);
  const result = await bed.signIn.verify({ email: EMAIL, code: code ?? '' }, ORIGIN);
  if (!result.ok) throw new Error('The code was refused');
  return result.value;
}

describe('signing in with a code (IDN-013; security §5.2)', () => {
  it('registers an email the store did not know, and opens a session', async () => {
    const bed = customerTestbed();
    const code = await codeFor(bed, ' Ada@Example.test');

    const result = await bed.signIn.verify({ email: EMAIL, code: code ?? '' }, ORIGIN);

    if (!result.ok) throw new Error('refused');
    expect(result.value.customer).toMatchObject({ email: EMAIL, state: 'registered' });
    expect(await bed.signIn.authenticate(result.value.token)).toMatchObject({
      ok: true,
      value: { id: result.value.customer.id },
    });
    expect(bed.events).toEqual(['created by shopper']);
  });

  it('registers the guest the store knows by the email, keeping the details', async () => {
    const bed = customerTestbed();
    const guest = await bed.useCases.create({
      email: EMAIL,
      firstName: 'Ada',
      lastName: '',
      phone: '',
      note: 'Pays late',
      tags: [],
      acceptsMarketing: false,
    });

    const { customer } = await signedIn(bed);

    expect(customer).toMatchObject({ firstName: 'Ada', note: 'Pays late', state: 'registered' });
    expect(guest).toMatchObject({ value: { customer: { id: customer.id } } });
  });

  it('takes a code once, and only the newest', async () => {
    const bed = customerTestbed();
    const old = (await codeFor(bed)) ?? '';
    const code = (await codeFor(bed)) ?? '';

    expect(await bed.signIn.verify({ email: EMAIL, code: old }, ORIGIN)).toMatchObject(REFUSED);
    expect(await bed.signIn.verify({ email: EMAIL, code }, ORIGIN)).toMatchObject({ ok: true });
    expect(await bed.signIn.verify({ email: EMAIL, code }, ORIGIN)).toMatchObject(REFUSED);
  });

  it('refuses the right code after five wrong ones', async () => {
    const bed = customerTestbed();
    const code = (await codeFor(bed)) ?? '';
    for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
      expect(await bed.signIn.verify({ email: EMAIL, code: '999999' }, ORIGIN)).toMatchObject(
        REFUSED,
      );
    }

    expect(await bed.signIn.verify({ email: EMAIL, code }, ORIGIN)).toMatchObject(REFUSED);
  });

  it('refuses an expired code, and a code of another email', async () => {
    const bed = customerTestbed();
    const code = (await codeFor(bed)) ?? '';

    expect(await bed.signIn.verify({ email: 'eve@example.test', code }, ORIGIN)).toMatchObject(
      REFUSED,
    );
    bed.clock.advance(CODE_LIFETIME_MS);
    expect(await bed.signIn.verify({ email: EMAIL, code }, ORIGIN)).toMatchObject(REFUSED);
    expect(await bed.signIn.issueCode(bed.requested.at(-1)!)).toBeNull();
  });

  it('sends a disabled customer nothing, and signs them out at once', async () => {
    const bed = customerTestbed();
    const { token, customer } = await signedIn(bed);

    await bed.useCases.update(customer.id, customer.version, { disabled: true });

    expect(await bed.signIn.authenticate(token)).toMatchObject({
      error: { code: 'unauthenticated' },
    });
    expect(await codeFor(bed)).toBeNull();
  });
});

describe('a session', () => {
  it('ends by signing out, and by its time', async () => {
    const bed = customerTestbed();
    const first = await signedIn(bed);
    const second = await signedIn(bed);

    await bed.signIn.signOut(first.token);
    expect(await bed.signIn.authenticate(first.token)).toMatchObject({ ok: false });
    expect(await bed.signIn.authenticate(second.token)).toMatchObject({ ok: true });
    bed.clock.advance(SESSION_LIFETIME_MS);
    expect(await bed.signIn.authenticate(second.token)).toMatchObject({ ok: false });
  });

  it('is deleted a day after its end', async () => {
    const bed = customerTestbed();
    await signedIn(bed);

    bed.clock.advance(SESSION_LIFETIME_MS + 1);
    expect(await bed.signIn.deleteEnded()).toBe(0);
    bed.clock.advance(24 * 60 * 60 * 1_000);
    expect(await bed.signIn.deleteEnded()).toBe(1);
  });

  it('ends when staff change the email', async () => {
    const bed = customerTestbed();
    const { token, customer } = await signedIn(bed);

    await bed.useCases.update(customer.id, customer.version, { email: 'new@example.test' });

    expect(await bed.signIn.authenticate(token)).toMatchObject({ ok: false });
  });
});
