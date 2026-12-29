// The manifest as a partner sent it: the SDK wrote it, but nothing proves that yet. Its shape is
// checked here, so that what reads it later meets no surprise; that it is the manifest of the code
// is proved where the code may run, in the pipeline (`sb-theme-manifest --check`).
import type { ThemeManifest } from '@sb/theme-sdk/document';
import { z } from 'zod';

const values = z.record(z.string(), z.unknown());
const settings = z.record(
  z.string(),
  z.looseObject({
    kind: z.string(),
    label: z.string(),
    group: z.string().optional(),
    info: z.string().optional(),
    options: z.array(z.looseObject({ value: z.string(), label: z.string() })).optional(),
  }),
);
const count = z.int().positive().nullable();

const manifestSchema = z.strictObject({
  manifestVersion: z.literal(1),
  name: z.string(),
  version: z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[0-9A-Za-z.-]{1,40})?$/),
  major: z.int().min(0),
  settings,
  stylePresets: z.array(z.strictObject({ name: z.string(), settings: values })),
  colorSchemes: z.array(z.string()).nullable(),
  sections: z.record(
    z.string(),
    z.strictObject({
      name: z.string(),
      category: z.string().optional(),
      settings,
      blocks: z.array(z.string()),
      maxBlocks: count,
      maxPerTemplate: count,
      templates: z.array(z.string()).nullable(),
      presets: z.array(
        z.strictObject({
          name: z.string(),
          settings: values,
          blocks: z.array(z.strictObject({ type: z.string(), settings: values })),
        }),
      ),
      loader: z.boolean(),
    }),
  ),
  blocks: z.record(z.string(), z.strictObject({ name: z.string(), settings, limit: count })),
  migrations: z.array(z.int().positive()),
});

/** The manifest, or where it is wrong. */
export function readManifest(
  value: unknown,
): { readonly manifest: ThemeManifest } | { readonly problem: string } {
  const parsed = manifestSchema.safeParse(value);
  if (!parsed.success) return { problem: parsed.error.issues[0]?.path.join('.') ?? '' };
  if (Number(parsed.data.version.split('.')[0]) !== parsed.data.major) return { problem: 'major' };
  // Verified boundary: every part that this platform reads has the type the SDK gives it.
  return { manifest: parsed.data as unknown as ThemeManifest };
}
