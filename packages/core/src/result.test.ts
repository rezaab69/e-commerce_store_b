import { describe, expect, it, vi } from 'vitest';

import {
  andThen,
  err,
  isErr,
  isOk,
  mapError,
  mapResult,
  ok,
  type Result,
  unwrap,
  unwrapOr,
} from './result.ts';

const success: Result<number, string> = ok(2);
const failure: Result<number, string> = err('out_of_stock');

describe('ok and err', () => {
  it('create tagged outcomes', () => {
    expect(ok(1)).toEqual({ ok: true, value: 1 });
    expect(err('nope')).toEqual({ ok: false, error: 'nope' });
  });

  it('are told apart by isOk and isErr', () => {
    expect(isOk(success)).toBe(true);
    expect(isErr(success)).toBe(false);
    expect(isOk(failure)).toBe(false);
    expect(isErr(failure)).toBe(true);
  });
});

describe('mapResult', () => {
  it('transforms the value of a success', () => {
    expect(mapResult(success, (value) => value * 10)).toEqual(ok(20));
  });

  it('returns a failure unchanged without calling the transform', () => {
    const transform = vi.fn((value: number) => value * 10);
    expect(mapResult(failure, transform)).toBe(failure);
    expect(transform).not.toHaveBeenCalled();
  });
});

describe('mapError', () => {
  it('transforms the error of a failure', () => {
    expect(mapError(failure, (error) => error.toUpperCase())).toEqual(err('OUT_OF_STOCK'));
  });

  it('returns a success unchanged without calling the transform', () => {
    const transform = vi.fn((error: string) => error.length);
    expect(mapError(success, transform)).toBe(success);
    expect(transform).not.toHaveBeenCalled();
  });
});

describe('andThen', () => {
  const half = (value: number): Result<number, string> =>
    value % 2 === 0 ? ok(value / 2) : err('odd');

  it('continues with the next operation after a success', () => {
    expect(andThen(success, half)).toEqual(ok(1));
    expect(andThen(ok(3), half)).toEqual(err('odd'));
  });

  it('short-circuits on the first failure', () => {
    const next = vi.fn(half);
    expect(andThen(failure, next)).toBe(failure);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('unwrapOr', () => {
  it('returns the value of a success, or the fallback for a failure', () => {
    expect(unwrapOr(success, 0)).toBe(2);
    expect(unwrapOr(failure, 0)).toBe(0);
  });
});

describe('unwrap', () => {
  it('returns the value of a success', () => {
    expect(unwrap(success)).toBe(2);
  });

  it('throws for a failure, naming a string error and keeping the error as the cause', () => {
    expect(() => unwrap(failure)).toThrow('unwrap() called on a failed result: out_of_stock');
    try {
      unwrap(err({ reason: 'structured' }));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe('unwrap() called on a failed result');
      expect((error as Error).cause).toEqual({ reason: 'structured' });
    }
  });
});
