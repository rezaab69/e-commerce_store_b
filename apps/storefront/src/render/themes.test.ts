import { describe, expect, it, vi } from 'vitest';

import { loadTheme, registeredTheme } from './themes.ts';

describe('loadTheme', () => {
  // The first import compiles the whole theme.
  it('loads the base theme for its major version', async () => {
    const theme = await loadTheme({ slug: 'base', major: 1 });
    expect(theme?.name).toBe('base');
    expect(theme?.sections).toHaveProperty('header');
  }, 20_000);

  it('knows no other major, no other theme, and nothing inherited', async () => {
    expect(await loadTheme({ slug: 'base', major: 2 })).toBeNull();
    expect(await loadTheme({ slug: 'unknown', major: 1 })).toBeNull();
    expect(await loadTheme({ slug: 'constructor', major: 1 })).toBeNull();
  });

  it('loads a theme only once it is asked for', async () => {
    const load = vi.fn(() => Promise.reject(new Error('not loaded')));
    const registry = { lazy: [{ major: 1, load, templates: vi.fn() }] };

    expect(load).not.toHaveBeenCalled();
    await expect(loadTheme({ slug: 'lazy', major: 1 }, registry)).rejects.toThrow('not loaded');
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('two majors of a theme (storefront §13)', () => {
  const major = (number: number) => ({
    major: number,
    load: () => Promise.reject(new Error(`major ${String(number)}`)),
    templates: vi.fn(),
  });
  const registry = { grown: [major(1), major(2)] };

  it('are rendered side by side, each store with its own', async () => {
    await expect(loadTheme({ slug: 'grown', major: 1 }, registry)).rejects.toThrow('major 1');
    await expect(loadTheme({ slug: 'grown', major: 2 }, registry)).rejects.toThrow('major 2');
    expect(await loadTheme({ slug: 'grown', major: 3 }, registry)).toBeNull();
  });

  it('are shown in demos by the newest', () => {
    expect(registeredTheme('grown', registry)?.major).toBe(2);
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
