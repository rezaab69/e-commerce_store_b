import { describe, expect, it } from 'vitest';

import { parseTraceparent, startServerSpan } from './trace-context.ts';

const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
const PARENT = '00f067aa0ba902b7';

/** A deterministic random source: byte i of every call is `seed + i`. */
function counting(seed: number): (buffer: Uint8Array) => void {
  return (buffer) => {
    buffer.set(Array.from({ length: buffer.length }, (_, index) => (seed + index) % 256));
  };
}

describe('parseTraceparent', () => {
  it('reads a version 00 header', () => {
    expect(parseTraceparent(`00-${TRACE}-${PARENT}-01`)).toEqual({
      traceId: TRACE,
      parentId: PARENT,
      sampled: true,
    });
    expect(parseTraceparent(`00-${TRACE}-${PARENT}-00`)?.sampled).toBe(false);
  });

  it('reads the known fields of a later version and ignores what follows them', () => {
    expect(parseTraceparent(`cc-${TRACE}-${PARENT}-09-what-the-future-holds`)).toEqual({
      traceId: TRACE,
      parentId: PARENT,
      sampled: true,
    });
  });

  it.each([
    ['absent', undefined],
    ['repeated', [`00-${TRACE}-${PARENT}-01`, `00-${TRACE}-${PARENT}-01`]],
    ['empty', ''],
    ['upper-case', `00-${TRACE.toUpperCase()}-${PARENT}-01`],
    ['the forbidden version ff', `ff-${TRACE}-${PARENT}-01`],
    ['version 00 with more fields', `00-${TRACE}-${PARENT}-01-extra`],
    ['a later version glued to more text', `cc-${TRACE}-${PARENT}-01extra`],
    ['an all-zero trace ID', `00-${'0'.repeat(32)}-${PARENT}-01`],
    ['an all-zero parent ID', `00-${TRACE}-${'0'.repeat(16)}-01`],
    ['a short trace ID', `00-${TRACE.slice(1)}-${PARENT}-01`],
    ['not hexadecimal', `00-${TRACE}-${PARENT}-0g`],
  ])('rejects a header that is %s', (_, header) => {
    expect(parseTraceparent(header)).toBeNull();
  });
});

describe('startServerSpan', () => {
  it('continues the incoming trace with a new span whose parent is the caller', () => {
    const span = startServerSpan(`00-${TRACE}-${PARENT}-01`, counting(1));

    expect(span).toEqual({
      traceId: TRACE,
      spanId: '0102030405060708',
      parentSpanId: PARENT,
      sampled: true,
    });
  });

  it('starts a new trace when the header is missing or invalid', () => {
    const span = startServerSpan('garbage', counting(16));

    expect(span.traceId).toBe('101112131415161718191a1b1c1d1e1f');
    expect(span.spanId).toBe('1011121314151617');
    expect(span.parentSpanId).toBeNull();
    expect(span.sampled).toBe(false);
  });

  it('never returns an all-zero identifier', () => {
    let calls = 0;
    const span = startServerSpan(undefined, (buffer) => {
      calls += 1;
      buffer.fill(calls <= 2 ? 0 : 7);
    });

    expect(span.traceId).toBe('07'.repeat(16));
    expect(span.spanId).toBe('07'.repeat(8));
  });
});
