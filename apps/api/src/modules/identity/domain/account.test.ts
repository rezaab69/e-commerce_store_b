import { describe, expect, it } from 'vitest';

import { normalizeEmail, preferredLocale } from './account.ts';

describe('normalizeEmail', () => {
  it('ignores case and surrounding spaces, as the citext column does', () => {
    expect(normalizeEmail('  Ada.Lovelace@Example.COM ')).toBe('ada.lovelace@example.com');
  });
});

describe('preferredLocale', () => {
  const supported = ['en', 'de', 'pt-BR'] as const;

  it('keeps a supported locale in its canonical form', () => {
    expect(preferredLocale('pt-br', supported)).toBe('pt-BR');
    expect(preferredLocale('de', supported)).toBe('de');
  });

  it('falls back to the language, then to the first supported locale', () => {
    expect(preferredLocale('de-AT', supported)).toBe('de');
    expect(preferredLocale('fa-IR', supported)).toBe('en');
    expect(preferredLocale(undefined, supported)).toBe('en');
  });

  it('falls back for a tag that is not BCP 47', () => {
    expect(preferredLocale('xx-!!', supported)).toBe('en');
  });
});
