// Runs a theme's sections, as `sb-theme check` does after the static check: with the sample store's
// data and with none, in every language the theme speaks (storefront §14, Resilience).
import type { ThemeDefinition } from '@sb/theme-sdk';
import { resolveTemplate, serializeManifest } from '@sb/theme-sdk/document';
import {
  loadSection,
  sampleDocument,
  sampleReferences,
  sampleRoute,
  sampleStorefront,
} from '@sb/theme-sdk/runtime';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { configure, propsOf, SAMPLE_STORE } from './page.tsx';

export const manifestOf = (theme: ThemeDefinition): string => serializeManifest(theme.manifest);

/** The sections that fail, each with the reason; empty when all of them render. */
export async function renderProblems(theme: ThemeDefinition): Promise<readonly string[]> {
  const { manifest } = theme;
  const problems = new Set<string>();
  const references = sampleReferences();
  const storefront = sampleStorefront();
  for (const locale of Object.keys(theme.locales)) {
    for (const [type, section] of Object.entries(manifest.sections)) {
      const definition = theme.sections[type];
      if (definition === undefined) continue;
      const route = sampleRoute((section.templates?.[0] ?? 'index') as 'index');
      configure(theme, {
        store: SAMPLE_STORE,
        currency: 'USD',
        timeZone: 'UTC',
        locale,
        settings: {},
        route,
      });
      const Section = definition.Component as (props: object) => ReactNode | Promise<ReactNode>;
      // A section without presets, as a header is, has its defaults only.
      for (const index of section.presets.length === 0 ? [0] : section.presets.keys()) {
        for (const fill of [true, false]) {
          const document = sampleDocument(manifest, type, index, { fill });
          const [resolved] = resolveTemplate(document, manifest, references).sections;
          if (resolved === undefined) continue;
          try {
            const { settings, blocks } = resolved;
            const outcome = await loadSection(definition, { settings, blocks, storefront, route });
            if (outcome.status === 'failed') throw outcome.error;
            const data = fill && outcome.status === 'loaded' ? outcome.data : null;
            renderToStaticMarkup(await Section(propsOf(resolved, data, route)));
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            problems.add(`${type} (${locale}, ${fill ? 'with' : 'without'} data): ${reason}`);
          }
        }
      }
    }
  }
  return [...problems];
}
