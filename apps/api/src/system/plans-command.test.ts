import type { Entitlements } from '@sb/contracts';
import { appError, err, ok, type Uuid, validationError } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import type { PlanRecord } from '../modules/billing/index.ts';
import { plansCommand, type PlansCommandDependencies } from './plans-command.ts';

const PLAN: PlanRecord = {
  id: '0193c0a0-0000-7000-8000-0000000000d1' as Uuid,
  code: 'growth',
  name: 'Growth',
  version: 2,
  priceMonthlyAmount: 1_290_000_000,
  priceAnnualAmount: 12_900_000_000,
  currencyCode: 'IRR',
  // The catalog, a stand-in here, is what checks the entitlements.
  entitlements: { 'staff.max': 5 } as Entitlements,
  visibility: 'public',
  createdAt: new Date('2026-12-26T10:00:00.000Z'),
};
const BY = { staffId: null, operator: 'grace' };

function setup(files: Record<string, string> = {}) {
  const lines: string[] = [];
  const plans = {
    list: vi.fn(() =>
      Promise.resolve([PLAN, { ...PLAN, version: 1, visibility: 'legacy' as const }]),
    ),
    publish: vi.fn<PlansCommandDependencies['plans']['publish']>(() =>
      Promise.resolve(ok({ ...PLAN, version: 3 })),
    ),
    setVisibility: vi.fn<PlansCommandDependencies['plans']['setVisibility']>(() =>
      Promise.resolve(ok(PLAN)),
    ),
  };
  const deps: PlansCommandDependencies = {
    plans,
    readFile: (path) =>
      files[path] === undefined
        ? Promise.reject(new Error('ENOENT'))
        : Promise.resolve(files[path]),
    operator: 'grace',
    print: (line) => lines.push(line),
  };
  return { run: (...args: string[]) => plansCommand(args, deps), plans, lines };
}

describe('pnpm platform plans (P7.1.1)', () => {
  it('lists every version, and publishes what show prints', async () => {
    const shown = setup();
    expect(await shown.run('list')).toBe(0);
    expect(shown.lines).toHaveLength(2);
    expect(shown.lines[0]).toContain('growth v2  public  Growth  1290000000 a month');
    shown.lines.length = 0;
    expect(await shown.run('show', 'growth')).toBe(0);

    const { run, plans, lines } = setup({ 'plan.json': shown.lines.join('\n') });
    expect(await run('publish', 'plan.json')).toBe(0);
    expect(plans.publish).toHaveBeenCalledWith(
      {
        code: PLAN.code,
        name: PLAN.name,
        priceMonthlyAmount: PLAN.priceMonthlyAmount,
        priceAnnualAmount: PLAN.priceAnnualAmount,
        currencyCode: PLAN.currencyCode,
        visibility: PLAN.visibility,
        entitlements: PLAN.entitlements,
      },
      BY,
    );
    expect(lines).toEqual(['growth v3 is published, public. Stores keep the version they have.']);
  });

  it('says what is wrong with a file', async () => {
    const { run, plans, lines } = setup({
      'text.json': 'growth',
      'null.json': 'null',
      'empty.json': '{}',
      'free.json': '{"code":"a","name":"A","currencyCode":"IRR"}',
      'seen.json':
        '{"code":"a","name":"A","currencyCode":"IRR","priceMonthlyAmount":1,"priceAnnualAmount":1}',
      'bad.json':
        '{"code":"A","name":"A","currencyCode":"IRR","priceMonthlyAmount":1,"priceAnnualAmount":1,"visibility":"public"}',
    });
    plans.publish.mockResolvedValue(
      err(validationError([{ path: 'code', code: 'invalid_format', message: 'Lowercase.' }])),
    );

    expect(await run('publish', 'missing.json')).toBe(1);
    for (const file of ['text', 'null', 'empty', 'free', 'seen']) {
      expect(await run('publish', `${file}.json`)).toBe(2);
    }
    expect(plans.publish).not.toHaveBeenCalled();
    expect(await run('publish', 'bad.json')).toBe(1);
    expect(lines.at(-1)).toBe('code: Lowercase.');
  });

  it('changes who sees a version', async () => {
    const { run, plans, lines } = setup();
    expect(await run('set-visibility', 'growth', '2', 'hidden')).toBe(0);
    expect(plans.setVisibility).toHaveBeenCalledWith(PLAN.id, 'hidden', BY);
    plans.setVisibility.mockResolvedValue(err(appError('conflict', 'Trials start on it.')));

    expect(await run('set-visibility', 'growth', '2', 'legacy')).toBe(1);
    expect(await run('set-visibility', 'growth', '9', 'legacy')).toBe(1);
    expect(await run('set-visibility', 'growth', '2', 'secret')).toBe(2);
    expect(await run('show', 'nothing')).toBe(1);
    expect(lines).toEqual([
      'growth v2 is hidden.',
      'Trials start on it.',
      'There is no version 9 of "growth".',
      'Unknown visibility secret: one of public, hidden, legacy.',
      'No plan has the code "nothing".',
    ]);
    expect(await run('delete', 'growth')).toBeUndefined();
  });
});
