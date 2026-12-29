// A block of an app (ADR-030): at the address the runtime gives it, and only while the store has it.
import { createFormatters } from '@sb/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AppBlock } from './app-block.tsx';
import { configureRenderContext, type RenderContext } from './context.ts';

const BLOCK = 'app_01h455vb4pex5vsknk084sn02q/size-guide';

const context = (store: Partial<RenderContext['store']>): RenderContext => ({
  locale: 'en',
  direction: 'ltr',
  formatters: createFormatters({ locale: 'en', timeZone: 'UTC' }),
  currency: 'EUR',
  mode: 'live',
  previewToken: null,
  labels: { salePrice: '', regularPrice: '', priceFrom: (price) => price },
  text: (key) => key,
  store: { name: 'Lamp Works', customerAccounts: false, policies: [], ...store },
  settings: {},
});

let store: Partial<RenderContext['store']>;
beforeEach(() => {
  store = {
    appBlocks: [
      { id: BLOCK, name: 'Size guide', url: 'https://app.example.com/guide?page=product' },
    ],
  };
  configureRenderContext(() => context(store));
});
afterEach(() => {
  configureRenderContext(null);
});

describe('AppBlock', () => {
  it('shows the app’s page in a frame with its name', () => {
    const html = renderToStaticMarkup(<AppBlock block={BLOCK} />);
    expect(html).toContain('src="https://app.example.com/guide?page=product"');
    expect(html).toContain('title="Size guide"');
  });

  it('is nothing without a choice, and once the store does not have the app', () => {
    expect(renderToStaticMarkup(<AppBlock block={null} />)).toBe('');
    store = { appBlocks: [] };
    expect(renderToStaticMarkup(<AppBlock block={BLOCK} />)).toBe('');
    store = {};
    expect(renderToStaticMarkup(<AppBlock block={BLOCK} />)).toBe('');
  });
});
