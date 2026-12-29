// What the page takes from the frame of a merchant's HTML (storefront §15): its height, from that
// frame only. That a browser keeps the two apart is proven in one (e2e/tests/custom-code.spec.ts).
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppFrame, HtmlFrame } from './html-frame.tsx';

const frame = () => screen.getByTitle<HTMLIFrameElement>('A booking form');

function tell(data: unknown, source: MessageEventSource | null = frame().contentWindow): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, source, origin: 'null' }));
  });
}

describe('HtmlFrame', () => {
  afterEach(cleanup);

  it('is as high as the frame says, within reason', () => {
    render(<HtmlFrame html="<p>Hello</p>" title="A booking form" inPreview={false} />);
    expect(frame().style.blockSize).toBe('0px');
    tell({ type: 'sb-html-height', height: 240 });
    expect(frame().style.blockSize).toBe('240px');
    tell({ type: 'sb-html-height', height: 9_999_999 });
    expect(frame().style.blockSize).toBe('10000px');
  });

  it('ignores other windows and other messages', () => {
    render(<HtmlFrame html="<p>Hello</p>" title="A booking form" inPreview={false} />);
    tell({ type: 'sb-html-height', height: 240 }, window);
    for (const data of [null, 'x', { height: 9 }, { type: 'other', height: 9 }]) tell(data);
    tell({ type: 'sb-html-height', height: '9' });
    tell({ type: 'sb-html-height', height: -9 });
    expect(frame().style.blockSize).toBe('0px');
  });

  it('tells the frame the colors around it, once loaded and at every render, and no more', () => {
    const on = (background: string) => (
      <div style={{ color: 'rgb(9, 9, 9)', background }}>
        <HtmlFrame html="<p>Hello</p>" title="A booking form" inPreview={false} />
      </div>
    );
    const { rerender } = render(on('rgb(1, 2, 3)'));
    const window = frame().contentWindow;
    if (window === null) throw new Error('A frame has a window');
    const post = vi.spyOn(window, 'postMessage');
    act(() => {
      frame().dispatchEvent(new Event('load'));
    });
    const look = { type: 'sb-html-look', color: 'rgb(9, 9, 9)', background: 'rgb(1, 2, 3)' };
    expect(post).toHaveBeenLastCalledWith(look, '*');
    rerender(on('rgb(4, 5, 6)'));
    expect(post).toHaveBeenLastCalledWith({ ...look, background: 'rgb(4, 5, 6)' }, '*');
    rerender(on('transparent'));
    expect(post).toHaveBeenLastCalledWith({ ...look, background: 'transparent' }, '*');
  });

  it('leaves clicks to the section in the editor’s preview', () => {
    render(<HtmlFrame html="<p>Hello</p>" title="A booking form" inPreview />);
    expect(frame().style.pointerEvents).toBe('none');
  });
});

describe('AppFrame (ADR-030)', () => {
  afterEach(cleanup);

  it('shows the app’s address apart from the page, as high as it says', () => {
    render(<AppFrame src="https://app.example.com/block" title="A booking form" inPreview />);
    expect(frame().getAttribute('src')).toBe('https://app.example.com/block');
    expect(frame().hasAttribute('srcdoc')).toBe(false);
    expect(frame().getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(frame().getAttribute('sandbox')).not.toContain('top-navigation');
    tell({ type: 'sb-html-height', height: 90 });
    expect(frame().style.blockSize).toBe('0px');
    tell({ type: 'sb-app-height', height: 90 });
    expect(frame().style.blockSize).toBe('90px');
  });
});
