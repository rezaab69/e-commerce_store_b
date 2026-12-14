import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { decodeCursor, encodeCursor, pageOf } from './pagination.ts';

const POSITION = z.tuple([z.iso.datetime(), z.uuid()]);
const SORT = 'createdAt:desc';

describe('cursors (API design §6.1)', () => {
  it('round-trip the position of the last item, opaquely', () => {
    const position = ['2026-12-08T10:00:00.000Z', '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f'];
    const cursor = encodeCursor(SORT, position);

    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(cursor, SORT, POSITION)).toEqual({ ok: true, value: position });
  });

  it('mean the first page when absent', () => {
    expect(decodeCursor(undefined, SORT, POSITION)).toEqual({ ok: true, value: null });
  });

  it('are refused for another sort, another shape, or when tampered with', () => {
    const position = ['2026-12-08T10:00:00.000Z', '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f'];
    for (const cursor of [
      encodeCursor('createdAt:asc', position),
      encodeCursor(SORT, ['yesterday', 'x']),
      encodeCursor(SORT, [position[0] ?? '']),
      Buffer.from('{"s":"createdAt:desc"}').toString('base64url'),
      Buffer.from('not json').toString('base64url'),
      '%%%',
    ]) {
      const decoded = decodeCursor(cursor, SORT, POSITION);
      expect(decoded.ok ? null : decoded.error).toMatchObject({
        code: 'validation_error',
        issues: [{ path: 'cursor', code: 'invalid_cursor' }],
      });
    }
  });

  it('are refused with the NUL character, which no text in the database holds', () => {
    const cursor = encodeCursor('title:asc', ['Lamp\0']);

    expect(decodeCursor(cursor, 'title:asc', z.tuple([z.string()])).ok).toBe(false);
  });
});

describe('pageOf', () => {
  const rows = [
    { id: 'c', at: 3 },
    { id: 'b', at: 2 },
    { id: 'a', at: 1 },
  ];
  const positionOf = (row: { id: string; at: number }) => [row.at, row.id];

  it('cuts the extra row off and points the next cursor at the last item', () => {
    const page = pageOf(rows, 2, 'at:desc', positionOf);

    expect(page.data).toEqual(rows.slice(0, 2));
    expect(page.page.hasMore).toBe(true);
    expect(
      decodeCursor(page.page.nextCursor ?? '', 'at:desc', z.tuple([z.int(), z.string()])),
    ).toEqual({
      ok: true,
      value: [2, 'b'],
    });
  });

  it('has no next cursor on the last page', () => {
    expect(pageOf(rows, 3, 'at:desc', positionOf).page).toEqual({
      nextCursor: null,
      hasMore: false,
    });
    expect(pageOf([], 25, 'at:desc', positionOf)).toEqual({
      data: [],
      page: { nextCursor: null, hasMore: false },
    });
  });
});
