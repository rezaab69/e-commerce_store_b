// `sb-theme dev`: the theme in a browser, on this machine only, with the sample store or with the
// products and menus of a store (its Storefront API, with a publishable key).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { type TemplateDocument, templateDocumentSchema } from '@sb/theme-sdk/document';

import { readThemeFolder } from './folder.ts';
import { documentOf, LOCALE_FIELD, STYLE_FIELD } from './preview/document.ts';
import type * as Load from './preview/load.tsx';
import type * as PageModule from './preview/page.tsx';
import type * as CartModule from './preview/sample-cart.ts';
import type * as StoreModule from './preview/store.ts';
import type { StoreAccess } from './preview/store.ts';
import { CLIENT_ENTRY, loadTheme, previewModule, serveTheme } from './vite.ts';

export interface DevOptions {
  readonly folder: string;
  readonly port: number;
  readonly store: StoreAccess | null;
  readonly print: (line: string) => void;
}

const BODY_MAX = 100_000;

async function bodyOf(request: IncomingMessage): Promise<string> {
  let text = '';
  request.setEncoding('utf8');
  for await (const chunk of request) {
    text += String(chunk);
    if (text.length > BODY_MAX) throw new Error('The request is too large');
  }
  return text;
}

function fieldsOf(request: IncomingMessage, text: string): Record<string, unknown> {
  if (request.headers['content-type']?.includes('json') !== true) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  const value: unknown = JSON.parse(text);
  return typeof value === 'object' && value !== null ? { ...value } : {};
}

function cookieOf(request: IncomingMessage, name: string): string | null {
  const pairs = (request.headers.cookie ?? '').split(';').map((pair) => pair.trim().split('='));
  const value = pairs.find(([key]) => key === name)?.[1];
  return value === undefined ? null : decodeURIComponent(value);
}

function templatesOf(folder: string): Readonly<Record<string, TemplateDocument>> {
  return Object.fromEntries(
    Object.entries(readThemeFolder(folder)).flatMap(([path, text]) => {
      const key = /^templates\/(.+)\.json$/.exec(path)?.[1];
      if (key === undefined) return [];
      const parsed = templateDocumentSchema.safeParse(JSON.parse(text));
      if (!parsed.success) throw new Error(`${path} is not a template`);
      return [[key, parsed.data] as const];
    }),
  );
}

export interface DevServer {
  readonly url: string;
  close(): Promise<void>;
}

export async function startDev({ folder, port, store, print }: DevOptions): Promise<DevServer> {
  const http = createServer((request, response) => {
    vite.middlewares(request, response, () => {
      void answer(request, response).catch((error: unknown) => {
        const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
        print(text);
        send(response, 500, 'text/plain', text);
      });
    });
  });
  const vite = await serveTheme(folder, http);
  const { createSampleCart } = await previewModule<typeof CartModule>(vite, 'sample-cart.ts');
  const cart = createSampleCart();
  const { storeSource } = await previewModule<typeof StoreModule>(vite, 'store.ts');
  // Asked once: a wrong key or address is told at the start.
  const fromStore =
    store === null
      ? null
      : await storeSource(store).catch(async (error: unknown) => {
          await vite.close();
          throw error;
        });

  function send(response: ServerResponse, status: number, type: string, body: string): void {
    response.writeHead(status, { 'content-type': `${type}; charset=utf-8` }).end(body);
  }

  async function page(
    request: IncomingMessage,
    url: URL,
  ): Promise<{ status: number; html: string }> {
    const theme = await loadTheme(vite);
    const { renderPage, sampleSource } = await previewModule<typeof Load>(vite, 'load.tsx');
    const { SAMPLE_STORE } = await previewModule<typeof PageModule>(vite, 'page.tsx');
    const wanted = cookieOf(request, LOCALE_FIELD) ?? theme.defaultLocale;
    const locale = Object.hasOwn(theme.locales, wanted) ? wanted : theme.defaultLocale;
    const style = cookieOf(request, STYLE_FIELD) ?? 'default';
    const rendered = await renderPage({
      theme,
      templates: templatesOf(folder),
      source: fromStore ?? sampleSource(SAMPLE_STORE),
      url,
      locale,
      style,
    });
    for (const { section, problem } of rendered.page.sections) {
      if (problem !== null) print(`${url.pathname}  ${section.type}: ${problem}`);
    }
    const document = documentOf({ theme, locale, style, script: CLIENT_ENTRY, ...rendered });
    return {
      status: rendered.status,
      html: await vite.transformIndexHtml(url.pathname, document),
    };
  }

  // One page at a time: the SDK's components read one render context.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work, work);
    last = next.catch(() => undefined);
    return next;
  };

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const isPost = request.method === 'POST';
    const fields = isPost ? fieldsOf(request, await bodyOf(request)) : {};
    if (url.pathname === '/@sb-theme/view') {
      const cookies = [LOCALE_FIELD, STYLE_FIELD].map((name) => {
        const value = fields[name];
        const chosen = typeof value === 'string' ? encodeURIComponent(value) : '';
        return `${name}=${chosen}; Path=/; SameSite=Lax`;
      });
      const back = new URL(request.headers.referer ?? '/', url).pathname;
      response.writeHead(303, { location: back, 'set-cookie': cookies }).end();
      return;
    }
    const shown = cart.answer(url.pathname, fields, cookieOf(request, LOCALE_FIELD) ?? 'en');
    if (shown !== null) {
      send(response, 200, 'application/json', JSON.stringify(shown));
      return;
    }
    if (url.pathname === '/search/suggest') {
      send(
        response,
        200,
        'application/json',
        JSON.stringify({
          query: url.searchParams.get('q') ?? '',
          products: [],
          collections: [],
          announcement: '',
        }),
      );
      return;
    }
    const { status, html } = await inTurn(() => page(request, url));
    send(response, status, 'text/html', html);
  }

  // This machine only: the preview runs unfinished code and has no sign-in.
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject).listen(port, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${String((http.address() as AddressInfo).port)}/`,
    close: async () => {
      await vite.close();
      http.closeAllConnections();
      await new Promise<void>((resolve) => {
        http.close(() => {
          resolve();
        });
      });
    },
  };
}
