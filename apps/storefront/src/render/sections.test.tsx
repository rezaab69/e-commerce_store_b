// The template renderer under React's server renderer, as the storefront streams a page: a failing
// section does not break its page (P3-WP4 Verify), and loaders run in parallel.
import type { StorefrontClient } from '@sb/theme-sdk';
import { defineBlock, defineSection, defineTheme, s } from '@sb/theme-sdk';
import { resolveTemplate, type TemplateDocument } from '@sb/theme-sdk/document';
import type { ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderSection, type RenderOptions, TemplateSections } from './sections.tsx';

let release: () => void = () => undefined;
const released = new Promise<void>((resolve) => {
  release = resolve;
});

const fine = defineSection({
  type: 'fine',
  name: 'Fine',
  settings: { heading: s.text({ label: 'Heading', default: 'Welcome' }) },
  Component: ({ settings }) => <h2>{settings.heading}</h2>,
});

const throws = defineSection({
  type: 'throws',
  name: 'Throws',
  Component: (): ReactNode => {
    throw new Error('The section broke');
  },
});

function Broken(): ReactNode {
  throw new Error('A component inside the section broke');
}

const throwsDeeper = defineSection({
  type: 'throws-deeper',
  name: 'Throws deeper',
  Component: () => (
    <div>
      <Broken />
    </div>
  ),
});

const failingLoader = defineSection({
  type: 'failing-loader',
  name: 'Failing loader',
  loader: (): Promise<string> => Promise.reject(new Error('The API is down')),
  Component: ({ data }) => <p>{data ?? 'Nothing to show yet'}</p>,
});

/** Waits for `second` to start: if loaders ran one after another, it would wait forever. */
const first = defineSection({
  type: 'first',
  name: 'First',
  loader: async () => {
    await released;
    return 'first loaded';
  },
  Component: ({ data }) => <p>{data ?? 'first timed out'}</p>,
});

const second = defineSection({
  type: 'second',
  name: 'Second',
  loader: () => {
    release();
    return Promise.resolve('second loaded');
  },
  Component: ({ data }) => <p>{data ?? 'second missing'}</p>,
});

const after = (ms: number, value: string): Promise<string> =>
  new Promise((resolve) => {
    setTimeout(() => {
      resolve(value);
    }, ms);
  });

/** Data that arrives well within the first flush's wait, and data that arrives long after it. */
const quick = defineSection({
  type: 'quick',
  name: 'Quick',
  loader: () => after(10, 'quick loaded'),
  Component: ({ data }) => <p>{data ?? 'quick missing'}</p>,
});

const slow = defineSection({
  type: 'slow',
  name: 'Slow',
  loader: () => after(400, 'slow loaded'),
  Component: ({ data }) => <p>{data ?? 'slow missing'}</p>,
});

const theme = defineTheme({
  name: 'fixture',
  version: '1.0.0',
  sections: [fine, throws, throwsDeeper, failingLoader, first, second, quick, slow],
});

function documentOf(...types: string[]): TemplateDocument {
  return {
    schemaVersion: 1,
    sections: Object.fromEntries(types.map((type, index) => [`s${String(index)}`, { type }])),
    order: types.map((_, index) => `s${String(index)}`),
  };
}

function optionsFor(draft: boolean): RenderOptions {
  return {
    theme,
    storefront: {} as StorefrontClient,
    route: { templateKey: 'index', path: '/', resource: null, searchParams: {}, query: {} },
    draft,
    failedMessage: (type) => `The section ${type} could not be shown`,
    storeId: 'store_test',
  };
}

async function render(document: TemplateDocument, draft = false) {
  const errors: unknown[] = [];
  const template = resolveTemplate(document, theme.manifest);
  const stream = await renderToReadableStream(
    <main>
      <TemplateSections template={template} templateKey="index" options={optionsFor(draft)} />
    </main>,
    { onError: (error) => void errors.push(error) },
  );
  await stream.allReady;
  return { html: await new Response(stream).text(), errors };
}

let logged: string[] = [];

beforeEach(() => {
  logged = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((line) => {
    logged.push(String(line));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TemplateSections', () => {
  it('renders every section in order, each framed for the editor', async () => {
    const { html } = await render(documentOf('fine', 'fine'));

    expect(html).toContain('data-sb-section-id="s0" data-sb-section-type="fine"');
    expect(html.indexOf('data-sb-section-id="s0"')).toBeLessThan(
      html.indexOf('data-sb-section-id="s1"'),
    );
    expect(html.match(/<h2>Welcome<\/h2>/g)).toHaveLength(2);
  });

  it('keeps the page when a section throws: nothing for shoppers, and the error reported', async () => {
    const { html } = await render(documentOf('fine', 'throws', 'fine'));

    expect(html.match(/<h2>Welcome<\/h2>/g)).toHaveLength(2);
    expect(html).toContain('data-sb-section-type="throws"');
    expect(html).not.toContain('could not be shown');
    expect(logged.join('')).toContain('"event":"section.render_failed"');
    expect(logged.join('')).toContain('The section broke');
  });

  it('shows a placeholder where a section failed, in draft mode', async () => {
    const { html } = await render(documentOf('throws', 'fine'), true);

    expect(html).toContain('The section throws could not be shown');
    expect(html).toContain('<h2>Welcome</h2>');
  });

  it('keeps the page when a component deeper in a section throws', async () => {
    const { html, errors } = await render(documentOf('fine', 'throws-deeper', 'fine'));

    expect(html.match(/<h2>Welcome<\/h2>/g)).toHaveLength(2);
    expect(errors).toHaveLength(1);
    expect(String(errors[0])).toContain('A component inside the section broke');
  });

  it('renders the empty state of a section whose loader failed, and reports it', async () => {
    const { html } = await render(documentOf('failing-loader', 'fine'));

    expect(html).toContain('<p>Nothing to show yet</p>');
    expect(html).toContain('<h2>Welcome</h2>');
    expect(logged.join('')).toContain('"event":"section.loader_failed"');
  });

  it('runs the loaders in parallel', async () => {
    const { html } = await render(documentOf('first', 'second'));

    expect(html).toContain('<p>first loaded</p>');
    expect(html).toContain('<p>second loaded</p>');
  });

  // P3-WP10: content the first flush carries is painted at once and reads without JavaScript;
  // a section whose data is late streams, and does not hold the page back.
  it('sends the sections whose data arrives in time with the first flush, and streams the rest', async () => {
    const template = resolveTemplate(documentOf('quick', 'slow'), theme.manifest);
    const stream = await renderToReadableStream(
      <main>
        <TemplateSections
          templateKey="index"
          template={template}
          options={{ ...optionsFor(false), firstFlushWaitMs: 100 }}
        />
      </main>,
    );
    const reader = (stream as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    const firstFlush = decoder.decode((await reader.read()).value);
    let rest = '';
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      rest += decoder.decode(chunk.value);
    }

    expect(firstFlush).toContain('<p>quick loaded</p>');
    expect(firstFlush).not.toContain('slow loaded');
    // The mark in its place, by which what follows it is held back (`IN_ORDER`).
    expect(firstFlush).toMatch(/data-sb-section-id="s1"[^>]*>(?:<!--[^>]*-->)*<template id="B:/);
    expect(firstFlush).toContain('[data-sb-section-id]:has(>template[id^="B:"])~');
    expect(rest).toContain('<p>slow loaded</p>');
  });

  it('skips a section whose type the theme does not have', async () => {
    const template = {
      sections: [{ id: 'x', type: 'gone', settings: {}, blocks: [] }],
      skipped: [],
    };
    const stream = await renderToReadableStream(
      <TemplateSections template={template} templateKey="index" options={optionsFor(false)} />,
    );
    await stream.allReady;
    expect(await new Response(stream).text()).toBe('');
  });
});

describe('renderSection', () => {
  it('reports a loader that ran out of time, and renders without data', async () => {
    const node = await renderSection(
      failingLoader,
      { id: 'a', type: 'failing-loader', settings: {}, blocks: [] },
      { status: 'timed_out' },
      optionsFor(false),
    );

    expect(node).toEqual(<p>Nothing to show yet</p>);
    expect(logged.join('')).toContain('"event":"section.loader_timed_out"');
  });

  it('gives blocks their editor attributes', async () => {
    const withBlocks = defineSection({
      type: 'with-blocks',
      name: 'With blocks',
      blocks: [defineBlock({ type: 'item', name: 'Item' })],
      Component: ({ blocks }) => (
        <ul>
          {blocks.map((block) => (
            <li key={block.id} {...block.attributes} />
          ))}
        </ul>
      ),
    });
    const node = await renderSection(
      withBlocks,
      {
        id: 'a',
        type: 'with-blocks',
        settings: {},
        blocks: [{ id: 'b1', type: 'item', settings: {} }],
      },
      { status: 'loaded', data: null },
      optionsFor(false),
    );
    const stream = await renderToReadableStream(<>{node}</>);
    expect(await new Response(stream).text()).toBe(
      '<ul><li data-sb-block-id="b1" data-sb-block-type="item"></li></ul>',
    );
  });
});
