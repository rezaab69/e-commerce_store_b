import { createUuidV7Generator, manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { DomPurifyRichTextSanitizer } from '../../../runtime/security/rich-text.ts';
import { type Policy, POLICY_TYPES, type PolicyType } from '../domain/policies.ts';
import { type PolicyRepository, PolicyUseCases, ShownPolicies } from './policies.ts';
import type { PolicyBusiness } from './policy-template.ts';

const STORE = '0197a000-0000-7000-8000-000000000001' as Uuid;

function testbed(business: Partial<PolicyBusiness> = {}) {
  const clock = manualClock(new Date('2026-12-24T10:00:00.000Z'));
  const rows = new Map<PolicyType, Policy & { readonly id: Uuid }>();
  const events: PolicyType[] = [];
  const repository: PolicyRepository = {
    list: () => Promise.resolve([...rows.values()].toReversed()),
    find: (type) => Promise.resolve(rows.get(type) ?? null),
    insert: (id, policy, now) => {
      if (rows.has(policy.type)) return Promise.resolve(null);
      rows.set(policy.type, { ...policy, id, updatedAt: now });
      return Promise.resolve(id);
    },
    update: (type, bodyHtml, expectedVersion, now) => {
      const row = rows.get(type);
      if (row?.version !== expectedVersion) return Promise.resolve(null);
      rows.set(type, { ...row, bodyHtml, version: expectedVersion + 1, updatedAt: now });
      return Promise.resolve(row.id);
    },
  };
  const useCases = new PolicyUseCases({
    clock,
    ids: createUuidV7Generator({ clock }),
    policies: () => repository,
    richText: new DomPurifyRichTextSanitizer(),
    events: {
      updated: ({ type }) => {
        events.push(type);
        return Promise.resolve();
      },
    },
    business: () =>
      Promise.resolve({
        storeName: 'Lamps & Co',
        locale: 'en',
        legalName: '',
        contactEmail: '',
        address: '',
        ...business,
      }),
  });
  return { clock, events, useCases, shown: new ShownPolicies(() => repository) };
}

describe('a store’s policies (CNT-005)', () => {
  it('are empty at version 1 until they are written, and then shown in their order', async () => {
    const { useCases, shown, events } = testbed();
    expect((await useCases.list()).map(({ type, version }) => [type, version])).toEqual(
      POLICY_TYPES.map((type) => [type, 1]),
    );
    expect(await shown.types()).toEqual([]);
    expect(await shown.get('terms')).toBeNull();

    const saved = await useCases.replace('terms', 1, '<p>Be kind.</p>');
    await useCases.replace('refund', 1, '<p>Send it back.</p>');

    expect(saved).toMatchObject({ kind: 'changed', policy: { version: 2, type: 'terms' } });
    expect(await shown.types()).toEqual(['refund', 'terms']);
    expect(await shown.get('terms')).toMatchObject({ bodyHtml: '<p>Be kind.</p>' });
    expect(events).toEqual(['terms', 'refund']);
  });

  it('keep safe markup only', async () => {
    const { useCases } = testbed();
    const saved = await useCases.replace(
      'terms',
      1,
      '<h2>Hi</h2><script>alert(1)</script><p onclick="x()">Text</p>',
    );
    expect(saved).toMatchObject({ policy: { bodyHtml: '<h2>Hi</h2><p>Text</p>' } });
  });

  it('are taken down when nothing is left of the text', async () => {
    const { useCases, shown } = testbed();
    await useCases.replace('terms', 1, '<p>Be kind.</p>');
    const emptied = await useCases.replace('terms', 2, '<p>&nbsp;</p>');

    expect(emptied).toMatchObject({ policy: { bodyHtml: '', version: 3 } });
    expect(await shown.types()).toEqual([]);
    expect(await shown.get('terms')).toBeNull();
  });

  it('change only at the version that was read, the first time too', async () => {
    const { useCases, events } = testbed();
    expect(await useCases.replace('terms', 4, '<p>Late</p>')).toMatchObject({
      kind: 'conflict',
      current: { version: 1, bodyHtml: '' },
    });
    await useCases.replace('terms', 1, '<p>First</p>');
    expect(await useCases.replace('terms', 1, '<p>Second</p>')).toMatchObject({
      kind: 'conflict',
      current: { version: 2, bodyHtml: '<p>First</p>' },
    });
    expect(events).toEqual(['terms']);
  });
});

describe('the starter templates', () => {
  it.each(POLICY_TYPES)('%s is text the sanitizer keeps whole', async (type) => {
    const template = await testbed().useCases.template(STORE, type);

    expect(new DomPurifyRichTextSanitizer().sanitize(template)).toBe(template);
    expect(template).toMatch(/^<h2>/u);
    expect(template).not.toMatch(/[{}]|undefined/u);
    expect(template).toContain('Lamps &amp; Co');
  });

  it('name the business as the settings do, and mark what is missing', async () => {
    const without = await testbed().useCases.template(STORE, 'privacy');
    expect(without).toContain('[your email address]');
    expect(without).toContain('[your business address]');

    const template = await testbed({
      legalName: 'Lamp <Works> GmbH',
      contactEmail: 'hello@lamps.example',
      address: '1 Main Street, Berlin',
      // No catalog has it: English.
      locale: 'fa',
    }).useCases.template(STORE, 'privacy');
    expect(template).toContain('Lamp &lt;Works&gt; GmbH');
    expect(template).toContain('hello@lamps.example');
    expect(template).toContain('1 Main Street, Berlin');
    expect(template).not.toContain('[your email address]');
    expect(template).not.toContain('[your business address]');
  });
});
