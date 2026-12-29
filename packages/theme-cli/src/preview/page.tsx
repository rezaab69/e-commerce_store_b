// A page of a theme, rendered the same on the server and in the browser. The platform's storefront
// runs a theme's sections as React Server Components; here the browser gets the data and renders
// them again, which needs no build and keeps client components working.
import type { CurrencyCode } from '@sb/core';
import { createFormatters, MESSAGES, supportedLocale, textDirection } from '@sb/i18n';
import {
  blockAttributes,
  type RouteContext,
  type StoreInfo,
  type ThemeDefinition,
} from '@sb/theme-sdk';
import type { ResolvedSection } from '@sb/theme-sdk/document';
import { configureRenderContext, SAMPLE, SectionFrame } from '@sb/theme-sdk/runtime';
import { Component, type JSX, type ReactNode } from 'react';
import { createTranslator } from 'use-intl/core';

export interface PreviewSection {
  readonly section: ResolvedSection;
  readonly data: unknown;
  /** The markup of a section whose component is asynchronous: a browser cannot run those. */
  readonly html: string | null;
  /** Why it could not be shown. */
  readonly problem: string | null;
}

export interface PreviewPage {
  readonly store: StoreInfo;
  readonly currency: CurrencyCode;
  readonly timeZone: string;
  readonly locale: string;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly route: RouteContext;
  readonly sections: readonly PreviewSection[];
}

export const SAMPLE_STORE: StoreInfo = {
  name: 'Lamp Works',
  customerAccounts: true,
  policies: SAMPLE.policies,
  appBlocks: SAMPLE.appBlocks,
};

type Translate = (key: string, values?: object) => string;

/** Sets what the SDK's components read, as the storefront does for each request. */
export function configure(theme: ThemeDefinition, page: Omit<PreviewPage, 'sections'>): void {
  const { locale, timeZone } = page;
  const { language } = new Intl.Locale(locale);
  const translate = createTranslator({
    locale,
    timeZone,
    messages: theme.locales[language] ?? theme.locales[theme.defaultLocale] ?? {},
    onError: (error) => {
      // eslint-disable-next-line no-console -- the developer reads the preview's terminal
      console.warn(`${theme.name}: ${error.message}`);
    },
  }) as unknown as Translate;
  // The platform's own words around a price.
  const own = createTranslator({
    locale,
    messages: MESSAGES[supportedLocale(locale)],
  }) as unknown as Translate;
  const context = {
    locale,
    direction: textDirection(locale),
    formatters: createFormatters({ locale, timeZone }),
    currency: page.currency,
    mode: 'live' as const,
    previewToken: null,
    labels: {
      regularPrice: own('storefront.price.regular'),
      salePrice: own('storefront.price.sale'),
      priceFrom: (price: string) => own('storefront.price.from', { price }),
    },
    text: (key: string, values?: object) => translate(key, values),
    store: page.store,
    settings: page.settings,
  };
  configureRenderContext(() => context);
}

/** What a section's component receives from the storefront. */
export function propsOf(section: ResolvedSection, data: unknown, route: RouteContext): object {
  return {
    section: { id: section.id, type: section.type },
    route,
    settings: section.settings,
    blocks: section.blocks.map((block) => ({ ...block, attributes: blockAttributes(block) })),
    data,
  };
}

export function Problem({
  type,
  message,
}: {
  readonly type: string;
  readonly message: string;
}): JSX.Element {
  return (
    <pre role="alert" style={{ margin: 0, padding: '1rem', whiteSpace: 'pre-wrap' }}>
      {`${type}: ${message}`}
    </pre>
  );
}

/** A mistake in one section leaves the others on the page. */
class Boundary extends Component<
  { readonly type: string; readonly children: ReactNode },
  { readonly message: string | null }
> {
  override state: { readonly message: string | null } = { message: null };
  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.message : String(error) };
  }
  override render(): ReactNode {
    const { message } = this.state;
    return message === null ? (
      this.props.children
    ) : (
      <Problem type={this.props.type} message={message} />
    );
  }
}

export function Page({
  theme,
  page: { route, sections },
}: {
  readonly theme: ThemeDefinition;
  readonly page: PreviewPage;
}): JSX.Element {
  return (
    <>
      {sections.map(({ section, data, html, problem }) => {
        const definition = theme.sections[section.type];
        // Verified boundary: the runtime resolved the settings by this section's schema.
        const Section = definition?.Component as ((props: object) => ReactNode) | undefined;
        return (
          <SectionFrame key={section.id} id={section.id} type={section.type} template={undefined}>
            {problem !== null || Section === undefined ? (
              <Problem type={section.type} message={problem ?? 'The theme has no such section'} />
            ) : html === null ? (
              <Boundary type={section.type}>
                <Section {...propsOf(section, data, route)} />
              </Boundary>
            ) : (
              // eslint-disable-next-line @eslint-react/dom-no-dangerously-set-innerhtml -- the section's own markup, rendered by React above
              <div dangerouslySetInnerHTML={{ __html: html }} />
            )}
          </SectionFrame>
        );
      })}
    </>
  );
}
