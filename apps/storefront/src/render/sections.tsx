// The template renderer (storefront §6 steps 6 and 7; P3.4.3): every section's loader starts at
// once, each within its time budget. The first flush waits a moment for them (P3-WP10): a section
// whose data is in by then is part of the first HTML, painted at once and readable without
// JavaScript; each later one streams in on its own as its data arrives.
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
  styleKey,
} from '@sb/theme-sdk/runtime';
import { type JSX, type ReactNode, Suspense } from 'react';

import { logEvent } from '../log.ts';
import { ElementStyles, isStyled } from './element-styles.tsx';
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
  /** How long the first flush waits for the sections' data; `FIRST_FLUSH_WAIT_MS` by default. */
  readonly firstFlushWaitMs?: number;
}

/**
 * How long the first flush of a page waits for its sections' data (P3-WP10). Enough for answers
 * from the shared cache and most from the API, short against the 600 ms time to first byte of
 * NFR-PERF-02; a loader that takes longer streams its section later, as before.
 */
const FIRST_FLUSH_WAIT_MS = 250;

/**
 * React sends a section apart from the first HTML when its data is late, and also when the page is
 * large (over about 12 KB, whatever is ready). What comes after it is there already, and would be
 * pushed down as it arrives, so it is not shown until then. React leaves a `<template>` in the
 * place of what is to come, and moves it in with a script: without scripts, nothing is held back.
 */
const LATER = '~[data-sb-section-id]';
const IN_ORDER =
  '@media (scripting:enabled){' +
  `[data-sb-section-id]:has(>template[id^="B:"])${LATER},` +
  `main:has([data-sb-section-id]>template[id^="B:"])${LATER}{visibility:hidden}}`;

/** Until every promise has settled, or `ms` have passed. */
async function settledWithin(promises: readonly Promise<unknown>[], ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const elapsed = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  await Promise.race([Promise.allSettled(promises), elapsed]);
  clearTimeout(timer);
}

/** A section's props as its component receives them (`SectionProps` of the SDK). */
function propsOf(section: ResolvedSection, data: unknown, route: RouteContext) {
  return {
    section: { id: section.id, type: section.type },
    route,
    settings: section.settings,
    blocks: section.blocks.map(({ id, type, settings }) => ({
      id,
      type,
      settings,
      attributes: {
        [EDITOR_ATTRIBUTES.blockId]: id,
        [EDITOR_ATTRIBUTES.blockType]: type,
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

/** A loader's outcome, and the outcome itself once it has settled. */
interface TrackedOutcome {
  readonly promise: Promise<LoaderOutcome<unknown>>;
  settled: LoaderOutcome<unknown> | null;
}

function tracked(promise: Promise<LoaderOutcome<unknown>>): TrackedOutcome {
  const outcome: TrackedOutcome = { promise, settled: null };
  // `loadSection` settles every loader into an outcome; it does not reject.
  void promise.then((settled) => {
    outcome.settled = settled;
  });
  return outcome;
}

/** The sections of a resolved template, in order. */
export async function TemplateSections({
  template,
  templateKey,
  options,
}: {
  readonly template: ResolvedTemplate;
  /** Which template or section group it is, for the editor. */
  readonly templateKey: string;
  readonly options: RenderOptions;
}): Promise<JSX.Element> {
  const { theme, storefront, route, draft, failedMessage } = options;
  const sections = template.sections.flatMap((section) => {
    const definition = theme.sections[section.type];
    if (definition === undefined) return [];
    // Started here, together: the loaders run in parallel, not one after another.
    const outcome = tracked(
      loadSection(definition, {
        settings: section.settings,
        blocks: section.blocks,
        storefront,
        route,
      }),
    );
    return [{ section, definition, outcome }];
  });
  await settledWithin(
    sections.map(({ outcome }) => outcome.promise),
    options.firstFlushWaitMs ?? FIRST_FLUSH_WAIT_MS,
  );
  // A section whose data is in is rendered now, so that it is part of the first flush: an async
  // component suspends even on a promise that has settled.
  const ready = await Promise.all(
    sections.map(({ section, definition, outcome }) =>
      outcome.settled === null
        ? Promise.resolve(null)
        : renderSection(definition, section, outcome.settled, options),
    ),
  );
  return (
    <>
      {sections.length === 0 ? null : (
        <style href="sb-in-order" precedence="sb-in-order">
          {IN_ORDER}
        </style>
      )}
      {sections.map(({ section, definition, outcome }, index) => (
        <SectionFrame
          key={section.id}
          id={section.id}
          type={section.type}
          template={draft ? templateKey : undefined}
          // In a draft any section may get a style at any moment.
          styleKey={draft || isStyled(section) ? styleKey(templateKey, section.id) : undefined}
        >
          <ElementStyles section={section} templateKey={templateKey} />
          <SectionBoundary draft={draft} message={failedMessage(section.type)}>
            {/* Every section is a boundary: on the server, React keeps an error thrown deep in a
                section inside it only at a Suspense boundary. */}
            <Suspense fallback={null}>
              {outcome.settled === null ? (
                <SectionContent
                  definition={definition}
                  section={section}
                  outcome={outcome.promise}
                  options={options}
                />
              ) : (
                ready[index]
              )}
            </Suspense>
          </SectionBoundary>
        </SectionFrame>
      ))}
    </>
  );
}
