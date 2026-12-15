import { describe, expect, it, vi } from 'vitest';

import { loadTheme, registeredTheme } from './themes.ts';

describe('loadTheme', () => {
  it('loads the base theme for its major version', async () => {
    const theme = await loadTheme({ slug: 'base', major: 1 });
    expect(theme?.name).toBe('base');
    expect(theme?.sections).toHaveProperty('header');
  });

  it('knows no other major, no other theme, and nothing inherited', async () => {
    expect(await loadTheme({ slug: 'base', major: 2 })).toBeNull();
    expect(await loadTheme({ slug: 'unknown', major: 1 })).toBeNull();
    expect(await loadTheme({ slug: 'constructor', major: 1 })).toBeNull();
  });

  it('loads a theme only once it is asked for', async () => {
    const load = vi.fn(() => Promise.reject(new Error('not loaded')));
    const registry = { lazy: { major: 1, load, templates: vi.fn() } };

    expect(load).not.toHaveBeenCalled();
    await expect(loadTheme({ slug: 'lazy', major: 1 }, registry)).rejects.toThrow('not loaded');
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('registeredTheme', () => {
  it('finds a shipped theme with its default templates, and nothing else', async () => {
    const base = registeredTheme('base');
    expect(base?.major).toBe(1);
    expect(Object.keys((await base?.templates()) ?? {})).toContain('product');
    expect(registeredTheme('unknown')).toBeNull();
    expect(registeredTheme('constructor')).toBeNull();
  });
});
