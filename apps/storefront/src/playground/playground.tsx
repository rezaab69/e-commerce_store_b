// The theme playground (storefront §14 Testing, §16; P3.5.7): every section of a theme with each
// of its presets, and each of its templates, rendered by the storefront's own renderer from the
// SDK's sample store, in any language and style preset. It is the basis of the theme's
// accessibility checks and visual baselines in both text directions (e2e/tests/theme.spec.ts).
// It answers in development and test only, on the stores domain itself, never on a store's host.
import { isPseudoLocale } from '@sb/i18n/pseudo';
import type { ThemeDefinition } from '@sb/theme-sdk';
import {
  presetSlug,
  resolveTemplate,
  resolveThemeSettings,
  type TemplateDocument,
  type TemplateKey,
  templateDocumentSchema,
  translatePresets,
} from '@sb/theme-sdk/document';
import {
  LAMP_WORKS,
  SAMPLE,
  sampleDocument,
  sampleReferences,
  sampleRoute,
  type SampleStore,
  sampleStorefront,
  withSampleSettings,
} from '@sb/theme-sdk/runtime';
import type { JSX } from 'react';

import { translatorFor } from '../i18n.ts';
import { assignRenderContext, renderContextFor } from '../render/request.ts';
import { type RenderOptions, TemplateSections } from '../render/sections.tsx';
import { registeredTheme } from '../render/themes.ts';

/** How a preset's label looks: small, apart from the theme's own styles. */
const LABEL_STYLE = {
  margin: 0,
  paddingBlock: '0.5rem',
  borderBlockStart: '1px dashed currentColor',
  fontFamily: 'ui-monospace, monospace',
  fontSize: '0.75rem',
} as const;

const TIME_ZONE = 'UTC';

export interface Playground {
  readonly theme: ThemeDefinition;
  readonly templates: Readonly<Record<string, unknown>>;
  readonly locale: string;
  /** The global settings with the style preset applied, resolved. */
  readonly settings: Readonly<Record<string, unknown>>;
  /** The store it pretends to be. */
  readonly store: SampleStore;
}

/**
 * The playground of a theme this storefront ships, in a language it has a catalog for or a
 * pseudo-locale (`en-XA`, `ar-XB`), and a style preset (`default`, or the slug of one); `null`
 * for anything else.
 */
export async function loadPlayground(
  slug: string,
  locale: string,
  style: string,
): Promise<Playground | null> {
  const registered = registeredTheme(slug);
  if (registered === null) return null;
  const [theme, templates] = await Promise.all([registered.load(), registered.templates()]);
  if (!Object.hasOwn(theme.locales, locale) && !isPseudoLocale(locale)) return null;
  const preset = theme.manifest.stylePresets.find(({ name }) => presetSlug(name) === style);
  if (preset === undefined && style !== 'default') return null;
  const store = registered.sample?.(locale) ?? LAMP_WORKS;
  return {
    theme,
    templates,
    locale,
    settings: resolveThemeSettings(preset?.settings ?? {}, theme.manifest, sampleReferences(store)),
    store,
  };
}

interface Prepared {
  readonly options: RenderOptions;
  /** The theme's text, for the playground's labels (section and preset names). */
  readonly text: (key: string) => string;
}

function prepare(
  { theme, locale, settings, store }: Playground,
  templateKey: TemplateKey,
): Prepared {
  const context = renderContextFor(theme, {
    storeName: store.name,
    customerAccounts: false,
    policies: SAMPLE.policies,
    appBlocks: SAMPLE.appBlocks,
    settings,
    locale,
    timeZone: TIME_ZONE,
    // The sample store's prices are in dollars.
    currency: 'USD',
    previewToken: null,
  });
  assignRenderContext(context);
  const t = translatorFor(locale);
  return {
    options: {
      theme,
      storefront: sampleStorefront(store),
      route: sampleRoute(templateKey, store),
      // Like a preview: a section that fails shows a placeholder instead of nothing.
      draft: true,
      failedMessage: (type) => t('storefront.section.failed', { type }),
      storeId: 'playground',
    },
    text: (key) => context.text(key),
  };
}

/** A document of the theme's package, with sample settings unless `empty`. */
function packaged(
  { theme, templates, store }: Playground,
  key: string,
  empty: boolean,
): TemplateDocument | null {
  const parsed = templateDocumentSchema.safeParse(templates[key]);
  if (!parsed.success) return null;
  return empty ? parsed.data : withSampleSettings(theme.manifest, parsed.data, store);
}

function Packaged({
  playground,
  templateKey,
  empty,
  options,
}: {
  readonly playground: Playground;
  readonly templateKey: TemplateKey;
  readonly empty: boolean;
  readonly options: RenderOptions;
}): JSX.Element | null {
  const document = packaged(playground, templateKey, empty);
  if (document === null) return null;
  const references = sampleReferences(playground.store);
  const template = resolveTemplate(document, playground.theme.manifest, references);
  return <TemplateSections template={template} templateKey="index" options={options} />;
}

/** Whether a section may be added to a template rather than only to a section group. */
function inTemplates(templates: readonly string[] | null): boolean {
  return templates === null || templates.some((place) => !place.startsWith('group.'));
}

/**
 * Every section that a template may hold, with each of its presets, between the section groups;
 * with `empty`, as when their data is missing (storefront §14 Resilience). Each preset is labelled
 * with its section's and its own name in the theme's text.
 */
export function PlaygroundSections({
  playground,
  empty,
}: {
  readonly playground: Playground;
  readonly empty: boolean;
}): JSX.Element {
  const { theme, store } = playground;
  const { options, text } = prepare(playground, 'index');
  // As the editor adds them: a preset's text in the language, not the keys of it.
  const manifest = translatePresets(theme.manifest, text);
  const sections = Object.entries(manifest.sections).filter(([, section]) =>
    inTemplates(section.templates),
  );
  return (
    <>
      <Packaged
        playground={playground}
        templateKey="group.header"
        empty={empty}
        options={options}
      />
      <main id="main-content">
        {sections.flatMap(([type, section]) =>
          section.presets.map((preset, index) => {
            const templateKey = (section.templates?.[0] ?? 'index') as TemplateKey;
            const document = sampleDocument(manifest, type, index, { fill: !empty, store });
            const template = resolveTemplate(document, manifest, sampleReferences(store));
            return (
              <div key={`${type}/${String(index)}`} data-playground={`${type}/${String(index)}`}>
                <p className="page-width" style={LABEL_STYLE}>
                  {`${text(section.name)} · ${text(preset.name)}`}
                </p>
                <TemplateSections
                  templateKey="index"
                  template={template}
                  options={{ ...options, route: sampleRoute(templateKey, store) }}
                />
              </div>
            );
          }),
        )}
      </main>
      <Packaged
        playground={playground}
        templateKey="group.footer"
        empty={empty}
        options={options}
      />
    </>
  );
}

/** One of the theme's default templates as a store receives it, filled with sample data. */
export function PlaygroundTemplate({
  playground,
  templateKey,
  empty,
}: {
  readonly playground: Playground;
  readonly templateKey: TemplateKey;
  readonly empty: boolean;
}): JSX.Element {
  const { options } = prepare(playground, templateKey);
  return (
    <>
      <Packaged
        playground={playground}
        templateKey="group.header"
        empty={empty}
        options={options}
      />
      <main id="main-content">
        <Packaged
          playground={playground}
          templateKey={templateKey}
          empty={empty}
          options={options}
        />
      </main>
      <Packaged
        playground={playground}
        templateKey="group.footer"
        empty={empty}
        options={options}
      />
    </>
  );
}
