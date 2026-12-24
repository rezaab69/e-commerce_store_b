import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { applyPatch, type JsonPatchOperation, jsonPointer } from './json-patch.ts';

const DOCUMENT = {
  order: ['a', 'b'],
  sections: { a: { type: 'hero', settings: { title: 'Hi' } }, b: { type: 'text' } },
};

function patched(operations: readonly JsonPatchOperation[], document: unknown = DOCUMENT): unknown {
  const result = applyPatch(document, operations);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value.document;
}

describe('applyPatch (RFC 6902)', () => {
  it('adds, replaces and removes members', () => {
    expect(
      patched([
        { op: 'add', path: '/sections/a/settings/size', value: 3 },
        { op: 'replace', path: '/sections/a/settings/title', value: 'Hello' },
        { op: 'remove', path: '/sections/b' },
      ]),
    ).toEqual({
      order: ['a', 'b'],
      sections: { a: { type: 'hero', settings: { title: 'Hello', size: 3 } } },
    });
  });

  it('inserts, appends, moves and removes array items', () => {
    expect(
      patched([
        { op: 'add', path: '/order/1', value: 'x' },
        { op: 'add', path: '/order/-', value: 'y' },
        { op: 'move', from: '/order/0', path: '/order/3' },
        { op: 'remove', path: '/order/0' },
      ]),
    ).toMatchObject({ order: ['b', 'y', 'a'] });
  });

  it('replaces the whole document, and reads escaped names', () => {
    expect(patched([{ op: 'replace', path: '', value: [1] }])).toEqual([1]);
    expect(
      patched([{ op: 'replace', path: '/a~1b/m~0n', value: 2 }], { 'a/b': { 'm~n': 1 } }),
    ).toEqual({ 'a/b': { 'm~n': 2 } });
    expect(jsonPointer(['a/b', 'm~n', 0])).toBe('/a~1b/m~0n/0');
  });

  it('leaves the document it is given as it was, and shares what did not change', () => {
    const before = structuredClone(DOCUMENT);
    const after = patched([
      { op: 'replace', path: '/sections/a/type', value: 'x' },
    ]) as typeof DOCUMENT;
    expect(DOCUMENT).toEqual(before);
    expect(after.sections.b).toBe(DOCUMENT.sections.b);
    expect(after.order).toBe(DOCUMENT.order);
  });

  it('tests a value, whatever the order of its members', () => {
    expect(
      patched([{ op: 'test', path: '/x', value: { b: [1], a: null } }], { x: { a: null, b: [1] } }),
    ).toEqual({ x: { a: null, b: [1] } });
    expect(applyPatch(DOCUMENT, [{ op: 'test', path: '/order/0', value: 'b' }])).toEqual({
      ok: false,
      error: { index: 0, code: 'test_failed' },
    });
  });

  it.each<[string, JsonPatchOperation]>([
    ['a member that is not there', { op: 'replace', path: '/nothing', value: 1 }],
    ['the parent of nothing', { op: 'add', path: '/no/where', value: 1 }],
    ['an index past the end', { op: 'add', path: '/order/3', value: 1 }],
    ['an index with a leading zero', { op: 'remove', path: '/order/01' }],
    ['the place after the last item, to remove it', { op: 'remove', path: '/order/-' }],
    ['a member of a text', { op: 'add', path: '/order/0/x', value: 1 }],
    ['an inherited member', { op: 'remove', path: '/toString' }],
    ['the prototype', { op: 'add', path: '/__proto__/polluted', value: 1 }],
    ['the prototype as a member', { op: 'add', path: '/__proto__', value: { polluted: 1 } }],
    ['a pointer without its slash', { op: 'remove', path: 'order' }],
    ['a place inside what moves', { op: 'move', from: '/sections', path: '/sections/a/in' }],
    ['the document itself, to remove it', { op: 'remove', path: '' }],
  ])('refuses %s, naming the operation', (_, operation) => {
    expect(applyPatch(DOCUMENT, [{ op: 'test', path: '/order/0', value: 'a' }, operation])).toEqual(
      {
        ok: false,
        error: { index: 1, code: 'cannot_apply' },
      },
    );
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('the inverse of a patch', () => {
  const name = fc.constantFrom('a', 'b', 'c', '~', '/');
  const { tree } = fc.letrec<{ tree: unknown }>((tie) => ({
    tree: fc.oneof(
      { maxDepth: 3 },
      fc.integer({ min: 0, max: 5 }),
      fc.array(tie('tree'), { maxLength: 3 }),
      fc.dictionary(name, tie('tree'), { maxKeys: 3 }),
    ),
  }));
  const path = fc
    .array(fc.oneof(name, fc.nat({ max: 3 }), fc.constant('-')), { maxLength: 3 })
    .map((segments) => jsonPointer(segments));
  const operation: fc.Arbitrary<JsonPatchOperation> = fc.oneof(
    fc.record({ op: fc.constantFrom('add' as const, 'replace' as const), path, value: tree }),
    fc.record({ op: fc.constant('remove' as const), path }),
    fc.record({ op: fc.constant('move' as const), from: path, path }),
  );

  it('brings back the document exactly, for whatever applies', () => {
    fc.assert(
      fc.property(tree, fc.array(operation, { maxLength: 4 }), (document, candidates) => {
        let current: unknown = document;
        const applied: JsonPatchOperation[] = [];
        for (const candidate of candidates) {
          const step = applyPatch(current, [candidate]);
          if (!step.ok) continue;
          current = step.value.document;
          applied.push(candidate);
        }
        const all = applyPatch(document, applied);
        if (!all.ok) throw new Error('what applied one by one applies together');
        expect(all.value.document).toEqual(current);
        const back = applyPatch(all.value.document, all.value.inverse);
        expect(back.ok && back.value.document).toEqual(document);
      }),
      { numRuns: 2_000 },
    );
  });
});
