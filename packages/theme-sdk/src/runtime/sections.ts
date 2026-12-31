// What the storefront runtime does with a section definition: run its loader under the loader
// contract, and mark sanitized HTML as safe for `RichText`.
import type { StorefrontClient } from '../data/client.ts';
import { type LoaderOutcome, runLoader } from '../data/loader.ts';
import type { RichTextHtml } from '../data/types.ts';
import type {
  AnySectionDefinition,
  BlockDefinition,
  Loader,
  RouteContext,
} from '../definitions.ts';
import type { ResolvedSection } from '../document/resolve.ts';
import type { SettingsSchema } from '../settings.ts';

export interface SectionLoadInput {
  readonly settings: Readonly<Record<string, unknown>>;
  readonly blocks: ResolvedSection['blocks'];
  readonly storefront: StorefrontClient;
  readonly route: RouteContext;
  readonly timeoutMs?: number;
}

/**
 * Runs a section's loader within its time budget; a section without a loader has `null` data.
 * The settings and blocks are the resolved ones of the section's schemas (`resolveTemplate`).
 */
export async function loadSection(
  section: AnySectionDefinition,
  { settings, blocks, storefront, route, timeoutMs }: SectionLoadInput,
): Promise<LoaderOutcome<unknown>> {
  if (section.loader === undefined) return { status: 'loaded', data: null };
  const loader = section.loader as Loader<SettingsSchema, unknown, BlockDefinition>;
  return runLoader(
    (signal) => loader({ settings, blocks, storefront, route, signal }),
    timeoutMs === undefined ? {} : { timeoutMs },
  );
}

/**
 * Marks HTML as sanitized, for `RichText`. Only the runtime calls it, on HTML the API sanitized:
 * descriptions, and `richtext` settings of a stored template.
 */
export function trustedHtml(html: string): RichTextHtml {
  return html as RichTextHtml;
}
