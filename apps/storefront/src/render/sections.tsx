// The template renderer (storefront §6 steps 6 and 7; P3.4.3): every section's loader starts at
// once, each within its time budget, and each section streams in on its own as its data arrives.
// A section is framed with the editor's attributes and sits in its own Suspense and error
// boundaries: a loader that fails or runs out of time gives the section no data (its empty
// state), and a component that throws renders nothing for shoppers and a placeholder in draft
// mode. Either way the failure is reported, and the page still ships.
import type {
  AnySectionDefinition,
  RouteContext,
  StorefrontClient,
  ThemeDefinition,
} from '@sb/theme-sdk';
import type { ResolvedSection, ResolvedTemplate } from '@sb/theme-sdk/document';
import {
  EDITOR_ATTRIBUTES,
  type LoaderOutcome,
  loadSection,
  SectionFrame,
} from '@sb/theme-sdk/runtime';
import { type JSX, type ReactNode, Suspense } from 'react';

import { logEvent } from '../log.ts';
import { SectionBoundary } from './section-boundary.tsx';
import { SectionPlaceholder } from './section-placeholder.tsx';

export interface RenderOptions {
  readonly theme: ThemeDefinition;
  readonly storefront: StorefrontClient;
  readonly route: RouteContext;
  readonly draft: boolean;
  /** The draft placeholder's text for a section type. */
  readonly failedMessage: (type: string) => string;
  /** For the logs: which store and page. */
  readonly storeId: string;
}

/** A section's props as its component receives them (`SectionProps` of the SDK). */
function propsOf(section: ResolvedSection, data: unknown, route: RouteContext) {
  return {
    section: { id: section.id, type: section.type },
    route,
    settings: section.settings,
    blocks: section.blocks.map((block) => ({
      ...block,
      attributes: {
        [EDITOR_ATTRIBUTES.blockId]: block.id,
        [EDITOR_ATTRIBUTES.blockType]: block.type,
      },
    })),
    data,
  };
}

/**
 * Renders a section's component with the outcome of its loader. Called as a function, not as an
 * element, so that an error thrown by the component's own code is caught here, on the server.
 */
export async function renderSection(
  definition: AnySectionDefinition,
  section: ResolvedSection,
  outcome: LoaderOutcome<unknown>,
  { draft, failedMessage, storeId, route }: Omit<RenderOptions, 'theme' | 'storefront'>,
): Promise<ReactNode> {
  const fields = { storeId, path: route.path, sectionId: section.id, sectionType: section.type };
  if (outcome.status === 'failed') logEvent('warn', 'section.loader_failed', fields, outcome.error);
  if (outcome.status === 'timed_out') logEvent('warn', 'section.loader_timed_out', fields);
  const data = outcome.status === 'loaded' ? outcome.data : null;
  // Verified boundary: the settings and blocks were resolved against this section's schema.
  const Component = definition.Component as (props: ReturnType<typeof propsOf>) => ReactNode;
  try {
    return await Component(propsOf(section, data, route));
  } catch (error) {
    logEvent('error', 'section.render_failed', fields, error);
    return draft ? <SectionPlaceholder message={failedMessage(section.type)} /> : null;
  }
}

async function SectionContent({
  definition,
  section,
  outcome,
  options,
}: {
  readonly definition: AnySectionDefinition;
  readonly section: ResolvedSection;
  readonly outcome: Promise<LoaderOutcome<unknown>>;
  readonly options: RenderOptions;
}): Promise<ReactNode> {
  return renderSection(definition, section, await outcome, options);
}

/** The sections of a resolved template, in order. */
export function TemplateSections({
  template,
  options,
}: {
  readonly template: ResolvedTemplate;
  readonly options: RenderOptions;
}): JSX.Element {
  const { theme, storefront, route, draft, failedMessage } = options;
  const sections = template.sections.flatMap((section) => {
    const definition = theme.sections[section.type];
    if (definition === undefined) return [];
    // Started here, together: the loaders run in parallel, not one after another.
    const outcome = loadSection(definition, { settings: section.settings, storefront, route });
    return [{ section, definition, outcome }];
  });
  return (
    <>
      {sections.map(({ section, definition, outcome }) => (
        <SectionFrame key={section.id} id={section.id} type={section.type}>
          <SectionBoundary draft={draft} message={failedMessage(section.type)}>
            <Suspense fallback={null}>
              <SectionContent
                definition={definition}
                section={section}
                outcome={outcome}
                options={options}
              />
            </Suspense>
          </SectionBoundary>
        </SectionFrame>
      ))}
    </>
  );
}
