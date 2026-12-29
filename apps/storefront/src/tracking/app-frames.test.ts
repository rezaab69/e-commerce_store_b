// @vitest-environment jsdom
// What apps add to every page (P8.6.2; ADR-030): apart from the page, and only as the visitor allows.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Frames from './app-frames.ts';
import type { AppFrame, AppFrames, Tracking } from './consent.ts';

const frameOf = (
  kind: AppFrame['kind'],
  consent: AppFrame['consent'],
  id: string = kind,
): AppFrame => ({
  id,
  kind,
  name: `The ${id}`,
  url: `https://app.example.com/${id}?page=index`,
  consent,
});

const on = (page: string, ...frames: AppFrame[]): AppFrames => ({
  page: { kind: page, resourceId: null },
  frames,
});

const frames = () => [...document.querySelectorAll('iframe')];

/** The messages to a frame, which jsdom does not load. */
function heard(frame: HTMLIFrameElement | undefined): ReturnType<typeof vi.fn> {
  const post = vi.fn();
  Object.defineProperty(frame, 'contentWindow', { value: { postMessage: post } });
  return post;
}

let loaded: typeof Frames;
beforeEach(async () => {
  vi.resetModules();
  loaded = await import('./app-frames.ts');
});
afterEach(() => {
  document.body.replaceChildren();
});

describe('the windows of apps', () => {
  it('stay apart from the page: no origin, no referrer, no way to move the page', () => {
    loaded.showEmbeds(on('index', frameOf('embed', 'none')), () => false);
    const [frame] = frames();
    const allowed = frame?.getAttribute('sandbox')?.split(' ') ?? [];
    expect(allowed).toContain('allow-scripts');
    expect(allowed).not.toContain('allow-same-origin');
    expect(allowed.filter((name) => name.startsWith('allow-top'))).toEqual([]);
    expect(frame?.referrerPolicy).toBe('no-referrer');
    expect(frame?.title).toBe('The embed');
  });

  it('come only with the consent they need, and are there once', () => {
    const chat = frameOf('embed', 'marketing');
    expect(loaded.showEmbeds(on('index', chat), () => false)).toBe(false);
    expect(frames()).toHaveLength(0);
    const may = (category: string) => category === 'marketing';
    expect(loaded.showEmbeds(on('index', chat), may)).toBe(true);
    const post = heard(frames()[0]);
    loaded.showEmbeds(on('product', chat), may);
    expect(frames()).toHaveLength(1);
    expect(post).toHaveBeenCalledWith(
      { type: 'sb-app-page', page: 'product', resourceId: null },
      '*',
    );
  });

  it('take the size they ask for, within limits, and hear nobody else', () => {
    loaded.showEmbeds(on('index', frameOf('embed', 'none')), () => false);
    const [frame] = frames();
    const say = (data: unknown, source: Window | null = frame?.contentWindow ?? null) =>
      window.dispatchEvent(new MessageEvent('message', { data, source }));
    say({ type: 'sb-app-size', width: 320, height: 9_000 });
    expect([frame?.style.inlineSize, frame?.style.blockSize]).toEqual(['320px', '640px']);
    say({ type: 'sb-app-size', width: 100, height: 100 }, window);
    for (const wrong of [
      null,
      'size',
      { type: 'other', width: 100, height: 100 },
      { type: 'sb-app-size', width: '100', height: 100 },
      { type: 'sb-app-size', width: Number.NaN, height: 100 },
    ]) {
      say(wrong);
    }
    expect([frame?.style.inlineSize, frame?.style.blockSize]).toEqual(['320px', '640px']);
  });

  it('are none of the pixels', () => {
    expect(loaded.showEmbeds(on('index', frameOf('pixel', 'analytics')), () => true)).toBe(false);
    expect(frames()).toHaveLength(0);
  });
});

describe('the pixels of apps', () => {
  const tracking = (...all: AppFrame[]): Tracking => ({
    consent: 'everywhere',
    googleAnalyticsId: '',
    metaPixelId: '',
    tagManagerId: '',
    apps: on('index', ...all),
  });

  it('count as pixels of the store', async () => {
    const { hasPixels } = await import('./consent.ts');
    expect(hasPixels(tracking(frameOf('pixel', 'analytics')))).toBe(true);
    expect(hasPixels(tracking(frameOf('embed', 'none')))).toBe(false);
    expect(hasPixels({ ...tracking(), apps: undefined })).toBe(false);
  });

  it('hear what happens once they are there, only those that are allowed', async () => {
    const { startPixels } = await import('./pixels.ts');
    const both = tracking(
      frameOf('pixel', 'analytics', 'counts'),
      frameOf('pixel', 'marketing', 'ads'),
    );
    const tell = startPixels(both, (category) => category === 'analytics');
    expect(frames().map(({ hidden, title }) => [hidden, title])).toEqual([[true, 'The counts']]);
    const [frame] = frames();
    const post = heard(frame);
    const view = { type: 'page_view', path: '/' } as const;
    tell(view);
    expect(post).not.toHaveBeenCalled();
    frame?.dispatchEvent(new Event('load'));
    expect(post).toHaveBeenCalledWith({ type: 'sb-app-event', event: view }, '*');
    tell(view);
    expect(post).toHaveBeenCalledTimes(2);
  });
});
