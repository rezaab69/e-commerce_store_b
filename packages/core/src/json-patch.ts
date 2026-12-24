// JSON Patch (RFC 6902) for the documents a merchant edits (storefront §12.3; P5.1.2, P5.1.5): the
// editor sends its changes as patches, the API applies them, and the inverse of each is what undo
// applies. `copy` is left out: a short patch of copies could grow a document without limit, and no
// editor operation needs it. Documents are never changed in place; what a patch does not touch is
// shared with the document before it.
import { err, ok, type Result } from './result.ts';

export type JsonPatchOperation =
  | { readonly op: 'add' | 'replace'; readonly path: string; readonly value: unknown }
  | { readonly op: 'test'; readonly path: string; readonly value: unknown }
  | { readonly op: 'remove'; readonly path: string }
  | { readonly op: 'move'; readonly from: string; readonly path: string };

export type JsonPatch = readonly JsonPatchOperation[];

export interface JsonPatchProblem {
  /** Which operation of the patch, from 0. */
  readonly index: number;
  /** A place that is not there or cannot be written, or a `test` that does not hold. */
  readonly code: 'cannot_apply' | 'test_failed';
}

export interface AppliedPatch {
  readonly document: unknown;
  /** The patch that brings back the document as it was. */
  readonly inverse: JsonPatch;
}

/** The JSON Pointer (RFC 6901) to `segments`. */
export function jsonPointer(segments: readonly (string | number)[]): string {
  return segments
    .map((segment) => `/${String(segment).replaceAll('~', '~0').replaceAll('/', '~1')}`)
    .join('');
}

function segmentsOf(pointer: string): string[] | null {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) return null;
  return pointer
    .slice(1)
    .split('/')
    .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'));
}

type Members = Readonly<Record<string, unknown>>;

function isMembers(value: unknown): value is Members {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const INDEX = /^(?:0|[1-9]\d{0,8})$/;

/** The position `segment` names in an array of `length` items; `null` past the end. */
function indexOf(segment: string, length: number): number | null {
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- INDEX is anchored, without nested repetition, at most 9 digits
  if (!INDEX.test(segment)) return null;
  const index = Number(segment);
  return index < length ? index : null;
}

const NOTHING = Symbol('nothing');

/** The value inside `container` that `segment` names, or `NOTHING`. */
function childOf(container: unknown, segment: string): unknown {
  if (Array.isArray(container)) {
    const index = indexOf(segment, container.length);
    return index === null ? NOTHING : (container[index] as unknown);
  }
  return isMembers(container) && Object.hasOwn(container, segment) ? container[segment] : NOTHING;
}

function valueAt(document: unknown, segments: readonly string[]): unknown {
  let value = document;
  for (const segment of segments) {
    value = childOf(value, segment);
    if (value === NOTHING) return NOTHING;
  }
  return value;
}

/** Changes the container at `segments` with `change`; `NOTHING` when either is impossible. */
function changedAt(
  document: unknown,
  segments: readonly string[],
  change: (container: unknown) => unknown,
): unknown {
  const [segment, ...rest] = segments;
  if (segment === undefined) return change(document);
  const child = childOf(document, segment);
  if (child === NOTHING) return NOTHING;
  const changed = changedAt(child, rest, change);
  return changed === NOTHING ? NOTHING : withChild(document, segment, changed);
}

/** `container` with the existing child `segment` replaced. */
function withChild(container: unknown, segment: string, value: unknown): unknown {
  if (Array.isArray(container)) {
    return (container as unknown[]).with(Number(segment), value);
  }
  return { ...(container as Members), [segment]: value };
}

interface Step {
  readonly document: unknown;
  readonly inverse: readonly JsonPatchOperation[];
}

function added(document: unknown, path: string, value: unknown): Step | null {
  const segments = segmentsOf(path);
  if (segments === null) return null;
  const last = segments.at(-1);
  if (last === undefined) {
    return { document: value, inverse: [{ op: 'replace', path: '', value: document }] };
  }
  const parent = segments.slice(0, -1);
  let inverse: JsonPatchOperation = { op: 'remove', path };
  const result = changedAt(document, parent, (container) => {
    if (Array.isArray(container)) {
      const items = container as readonly unknown[];
      const index = last === '-' ? items.length : indexOf(last, items.length + 1);
      if (index === null) return NOTHING;
      inverse = { op: 'remove', path: jsonPointer([...parent, index]) };
      return items.toSpliced(index, 0, value);
    }
    // `__proto__` would set the object's prototype in place of a member.
    if (!isMembers(container) || last === '__proto__') return NOTHING;
    if (Object.hasOwn(container, last)) {
      inverse = { op: 'replace', path, value: container[last] };
    }
    return { ...container, [last]: value };
  });
  return result === NOTHING ? null : { document: result, inverse: [inverse] };
}

function replaced(document: unknown, path: string, value: unknown): Step | null {
  const segments = segmentsOf(path);
  const before = segments === null ? NOTHING : valueAt(document, segments);
  if (segments === null || before === NOTHING) return null;
  const last = segments.at(-1);
  return {
    document:
      last === undefined
        ? value
        : changedAt(document, segments.slice(0, -1), (container) =>
            withChild(container, last, value),
          ),
    inverse: [{ op: 'replace', path, value: before }],
  };
}

function removed(document: unknown, path: string): (Step & { readonly value: unknown }) | null {
  const segments = segmentsOf(path);
  const last = segments?.at(-1);
  if (segments === null || last === undefined) return null;
  const value = valueAt(document, segments);
  if (value === NOTHING) return null;
  return {
    document: changedAt(document, segments.slice(0, -1), (container) =>
      Array.isArray(container)
        ? (container as readonly unknown[]).toSpliced(Number(last), 1)
        : Object.fromEntries(
            Object.entries(container as Members).filter(([name]) => name !== last),
          ),
    ),
    inverse: [{ op: 'add', path, value }],
    value,
  };
}

function moved(document: unknown, from: string, path: string): Step | null {
  if (path.startsWith(`${from}/`)) return null;
  const taken = removed(document, from);
  if (taken === null) return null;
  const put = added(taken.document, path, taken.value);
  return put === null
    ? null
    : { document: put.document, inverse: [...put.inverse, ...taken.inverse] };
}

function equal(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => equal(item, b[index]));
  }
  if (isMembers(a) && isMembers(b)) {
    const names = Object.keys(a);
    return (
      names.length === Object.keys(b).length &&
      names.every((name) => Object.hasOwn(b, name) && equal(a[name], b[name]))
    );
  }
  return a === b;
}

function stepOf(
  document: unknown,
  operation: Exclude<JsonPatchOperation, { readonly op: 'test' }>,
): Step | null {
  switch (operation.op) {
    case 'add':
      return added(document, operation.path, operation.value);
    case 'replace':
      return replaced(document, operation.path, operation.value);
    case 'remove':
      return removed(document, operation.path);
    case 'move':
      return moved(document, operation.from, operation.path);
  }
}

/** Applies every operation in order, or none: the first that cannot be is named. */
export function applyPatch(
  document: unknown,
  patch: JsonPatch,
): Result<AppliedPatch, JsonPatchProblem> {
  let current = document;
  // The last step is undone first.
  const undo: (readonly JsonPatchOperation[])[] = [];
  for (const [index, operation] of patch.entries()) {
    if (operation.op === 'test') {
      const segments = segmentsOf(operation.path);
      if (segments === null || !equal(valueAt(current, segments), operation.value)) {
        return err({ index, code: 'test_failed' });
      }
      continue;
    }
    const step = stepOf(current, operation);
    if (step === null) return err({ index, code: 'cannot_apply' });
    current = step.document;
    undo.push(step.inverse);
  }
  return ok({ document: current, inverse: undo.toReversed().flat() });
}

/** A place in an array, where `add` inserts instead of replacing. */
const ARRAY_PLACE = /\/(?:-|0|[1-9]\d*)$/;

function written({ op, path }: JsonPatchOperation): string | null {
  if (op === 'test' || op === 'move' || path === '' || ARRAY_PLACE.test(path)) return null;
  return path;
}

/**
 * A shorter patch to the same end, for one that applies: of the values written to one member one
 * after another, as typing in a field does, only the last counts.
 */
export function compressPatch(patch: JsonPatch): JsonPatch {
  const compressed: JsonPatchOperation[] = [];
  for (const operation of patch) {
    const path = written(operation);
    const last = compressed.at(-1);
    if (
      path === null ||
      last === undefined ||
      written(last) !== path ||
      operation.op === 'remove'
    ) {
      compressed.push(operation);
      continue;
    }
    if (operation.op !== 'add' && operation.op !== 'replace') continue;
    // `add` replaces a member that is there; the one before it no longer says whether it is.
    compressed[compressed.length - 1] = { op: 'add', path, value: operation.value };
  }
  return compressed;
}
