import { INVENTORY_ADJUSTMENT_REASONS as CONTRACT_REASONS } from '@sb/contracts';
import { INVENTORY_ADJUSTMENT_REASONS as TABLE_REASONS } from '@sb/db';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  ADJUSTMENT_REASONS,
  applyStockChange,
  availableOf,
  availableForSale,
  sellable,
  QUANTITY_MAX,
  type StockChange,
  type StockLevel,
} from './stock.ts';

const EMPTY: StockLevel = { onHand: 0, committed: 0, reserved: 0 };

describe('availability (commerce flows §6.1)', () => {
  it('is on hand less committed and reserved', () => {
    expect(availableOf({ onHand: 10, committed: 3, reserved: 2 })).toBe(5);
    expect(availableOf({ onHand: -2, committed: 1, reserved: 0 })).toBe(-3);
  });

  it('sells what is untracked, what keeps selling, and what is available', () => {
    const empty = { onHand: 1, committed: 1, reserved: 0 };

    expect(availableForSale(empty, { tracked: false, policy: 'deny' })).toBe(true);
    expect(availableForSale(empty, { tracked: true, policy: 'continue' })).toBe(true);
    expect(availableForSale(empty, { tracked: true, policy: 'deny' })).toBe(false);
    expect(availableForSale({ ...empty, onHand: 2 }, { tracked: true, policy: 'deny' })).toBe(true);
    expect(sellable(0, { tracked: true, policy: 'deny' })).toBe(false);
    expect(sellable(-1, { tracked: true, policy: 'continue' })).toBe(true);
  });
});

describe('a change to what is on hand (P2.3.2)', () => {
  it('adds a delta and records it', () => {
    const level = { onHand: 5, committed: 1, reserved: 1 };

    expect(applyStockChange(level, { kind: 'delta', delta: -3 }, 'deny')).toEqual({
      ok: true,
      value: { level: { onHand: 2, committed: 1, reserved: 1 }, onHandDelta: -3 },
    });
  });

  it('sets a counted quantity and records the difference', () => {
    expect(
      applyStockChange(
        { onHand: 5, committed: 0, reserved: 0 },
        { kind: 'set', onHand: 12 },
        'deny',
      ),
    ).toEqual({
      ok: true,
      value: { level: { onHand: 12, committed: 0, reserved: 0 }, onHandDelta: 7 },
    });
  });

  it('records nothing for a count that matches', () => {
    expect(
      applyStockChange(
        { onHand: 4, committed: 0, reserved: 0 },
        { kind: 'set', onHand: 4 },
        'deny',
      ),
    ).toEqual({
      ok: true,
      value: { level: { onHand: 4, committed: 0, reserved: 0 }, onHandDelta: 0 },
    });
  });

  it('never takes a variant that stops selling below what is committed and reserved', () => {
    const level = { onHand: 5, committed: 2, reserved: 1 };

    expect(applyStockChange(level, { kind: 'delta', delta: -3 }, 'deny')).toEqual({
      ok: false,
      error: { kind: 'insufficient_stock', available: 2 },
    });
    expect(applyStockChange(level, { kind: 'set', onHand: 2 }, 'deny')).toEqual({
      ok: false,
      error: { kind: 'insufficient_stock', available: 2 },
    });
    expect(applyStockChange(level, { kind: 'delta', delta: -2 }, 'deny').ok).toBe(true);
  });

  it('lets a variant that keeps selling go below zero', () => {
    expect(applyStockChange(EMPTY, { kind: 'delta', delta: -4 }, 'continue')).toMatchObject({
      ok: true,
      value: { level: { onHand: -4 } },
    });
  });

  it('always lets stock arrive, even where too little is available', () => {
    const short = { onHand: 1, committed: 3, reserved: 0 };

    expect(applyStockChange(short, { kind: 'delta', delta: 1 }, 'deny')).toMatchObject({
      ok: true,
      value: { level: { onHand: 2 } },
    });
  });

  it('keeps what is on hand within the bound', () => {
    expect(
      applyStockChange({ ...EMPTY, onHand: QUANTITY_MAX }, { kind: 'delta', delta: 1 }, 'deny'),
    ).toEqual({ ok: false, error: { kind: 'out_of_range' } });
    expect(
      applyStockChange(
        { ...EMPTY, onHand: -QUANTITY_MAX },
        { kind: 'delta', delta: -1 },
        'continue',
      ),
    ).toEqual({ ok: false, error: { kind: 'out_of_range' } });
  });
});

const changeArbitrary: fc.Arbitrary<StockChange> = fc.oneof(
  fc
    .integer({ min: -50, max: 50 })
    .filter((delta) => delta !== 0)
    .map((delta) => ({ kind: 'delta' as const, delta })),
  fc.integer({ min: 0, max: 100 }).map((onHand) => ({ kind: 'set' as const, onHand })),
);

describe('the invariants of stock (NFR-DATA-03; testing strategy §5.3)', () => {
  it('the recorded deltas always sum to what is on hand', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('deny' as const, 'continue' as const),
        fc.array(changeArbitrary, { maxLength: 60 }),
        (policy, changes) => {
          let level = EMPTY;
          let ledger = 0;
          for (const change of changes) {
            const applied = applyStockChange(level, change, policy);
            if (!applied.ok) continue;
            level = applied.value.level;
            ledger += applied.value.onHandDelta;
          }
          expect(ledger).toBe(level.onHand);
        },
      ),
    );
  });

  it('a variant that stops selling never has less than nothing available', () => {
    fc.assert(
      fc.property(
        fc.record({
          committed: fc.integer({ min: 0, max: 20 }),
          reserved: fc.integer({ min: 0, max: 20 }),
        }),
        fc.array(changeArbitrary, { maxLength: 60 }),
        ({ committed, reserved }, changes) => {
          let level: StockLevel = { onHand: committed + reserved, committed, reserved };
          for (const change of changes) {
            const applied = applyStockChange(level, change, 'deny');
            if (applied.ok) level = applied.value.level;
            expect(availableOf(level)).toBeGreaterThanOrEqual(0);
          }
        },
      ),
    );
  });

  it('a refused change leaves the level as it was', () => {
    fc.assert(
      fc.property(fc.integer({ min: -20, max: 20 }), changeArbitrary, (onHand, change) => {
        const level = { onHand, committed: 0, reserved: 0 };
        const applied = applyStockChange(level, change, 'deny');
        if (!applied.ok) expect(level).toEqual({ onHand, committed: 0, reserved: 0 });
        else expect(applied.value.level.onHand - level.onHand).toBe(applied.value.onHandDelta);
      }),
    );
  });
});

describe('adjustment reasons (INV-003)', () => {
  it('are those of the contract and the table', () => {
    expect(ADJUSTMENT_REASONS).toEqual(CONTRACT_REASONS);
    expect(ADJUSTMENT_REASONS).toEqual(TABLE_REASONS);
  });
});
