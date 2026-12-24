// A JSON Patch (RFC 6902) as a request carries it (storefront §12.3; P5.1.2): the operations
// `applyPatch` of `@sb/core` knows, `copy` left out.
import { z } from 'zod';

/** The most operations of one patch. */
export const JSON_PATCH_MAX = 200;

const Pointer = z
  .string()
  .max(1_000)
  .regex(/^(?:\/.*)?$/s)
  .meta({
    description: 'A JSON Pointer (RFC 6901), such as `/sections/hero/settings/title`.',
  });

/** Any JSON value; one that is not there is refused, as `undefined` is no JSON. */
const Value = z.json().meta({ description: 'Any JSON value.' });

export const JsonPatchBody = z
  .array(
    z.discriminatedUnion('op', [
      z.strictObject({ op: z.literal('add'), path: Pointer, value: Value }),
      z.strictObject({ op: z.literal('replace'), path: Pointer, value: Value }),
      z.strictObject({ op: z.literal('remove'), path: Pointer }),
      z.strictObject({ op: z.literal('move'), from: Pointer, path: Pointer }),
      z.strictObject({ op: z.literal('test'), path: Pointer, value: Value }),
    ]),
  )
  .min(1)
  .max(JSON_PATCH_MAX)
  .meta({
    id: 'JsonPatch',
    description: 'Changes in order (RFC 6902), all made or none; without `copy`.',
  });

export type JsonPatchBody = z.output<typeof JsonPatchBody>;
