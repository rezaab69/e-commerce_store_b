import { afterEach, describe, expect, it, vi } from 'vitest';

import { commandOf, keepsKeys, repeatKey } from './shortcuts.ts';

const press = (key: string, held: KeyboardEventInit = {}) =>
  commandOf(new KeyboardEvent('keydown', { key, ...held }));

afterEach(() => {
  document.body.replaceChildren();
});

describe('commandOf', () => {
  it('knows the editor’s keys, with Ctrl or ⌘', () => {
    expect(press('c', { ctrlKey: true })).toBe('copy');
    expect(press('V', { metaKey: true })).toBe('paste');
    expect(press('d', { ctrlKey: true })).toBe('duplicate');
    expect(press('Delete')).toBe('remove');
    expect(press('ArrowUp', { altKey: true })).toBe('up');
    expect(press('?', { shiftKey: true })).toBe('help');
  });

  it('leaves every other key alone', () => {
    expect(press('c')).toBeNull();
    expect(press('c', { ctrlKey: true, shiftKey: true })).toBeNull();
    expect(press('c', { ctrlKey: true, metaKey: true })).toBeNull();
    expect(press('ArrowUp')).toBeNull();
    expect(press('z', { ctrlKey: true })).toBeNull();
  });
});

describe('keepsKeys', () => {
  const within = (html: string) => {
    document.body.innerHTML = html;
    return document.querySelector('[data-here]');
  };

  it('leaves the keys to what is typed in, and to what lies on top', () => {
    expect(keepsKeys(within('<input data-here>'))).toBe(true);
    expect(keepsKeys(within('<textarea data-here></textarea>'))).toBe(true);
    expect(keepsKeys(within('<div role="dialog"><button data-here></button></div>'))).toBe(true);
  });

  it('takes them everywhere else', () => {
    expect(keepsKeys(within('<button data-here></button>'))).toBe(false);
    expect(keepsKeys(within('<input type="range" data-here>'))).toBe(false);
    expect(keepsKeys(window)).toBe(false);
  });
});

it('repeats a key of the preview for the listeners of the editor', () => {
  const heard = vi.fn((event: KeyboardEvent) => [commandOf(event), event.shiftKey]);
  window.addEventListener('keydown', heard, { once: true });
  repeatKey({ key: 'x', command: true, shift: false, alt: false });
  expect(heard).toHaveReturnedWith(['cut', false]);
});
