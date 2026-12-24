import { describe, expect, it } from 'vitest';

import { problem } from '../../test/fake-api.ts';
import { effectiveOf, previewMessage, refusedSettings, toStore } from './setting-changes.ts';

const HERO = { template: 'index', sectionId: 'hero', blockId: null };
const text = { kind: 'text', label: 'Heading', maxLength: 10 } as const;
const radius = { kind: 'range', label: 'R', min: 0, max: 9, step: 1, default: 6 } as const;
const color = { kind: 'color', label: 'C' } as const;

describe('changes in the inspector (P5.3.3)', () => {
  it('stores only what differs from the default', () => {
    expect(toStore(radius, 4)).toBe(4);
    expect(toStore(radius, 6)).toBeUndefined();
    expect(toStore(text, '')).toBeUndefined();
    expect(effectiveOf(radius, undefined)).toBe(6);
    expect(effectiveOf(text, undefined)).toBe('');
  });

  it('shows text and tokens of a section at once, and leaves the rest to the server', () => {
    const patch = { type: 'patch', target: HERO, setting: 'x' };
    expect(previewMessage(HERO, 'x', text, 'Hi')).toEqual({
      ...patch,
      format: 'text',
      value: 'Hi',
    });
    const rich = { ...text, kind: 'richtext' } as const;
    expect(previewMessage(HERO, 'x', rich, '<p>a</p>')).toMatchObject({ format: 'html' });
    const scheme = { kind: 'color_scheme', label: 'S' } as const;
    expect(previewMessage(HERO, 'x', scheme, 'dark')).toMatchObject({ value: 'dark' });
    expect(previewMessage(HERO, 'x', radius, 4)).toBeNull();
    const alignment = { kind: 'alignment', label: 'A', default: 'start' } as const;
    expect(previewMessage(HERO, 'x', alignment, null)).toBeNull();
  });

  it('shows the theme’s own settings that styles read', () => {
    const of = (descriptor: Parameters<typeof previewMessage>[2], value: unknown) =>
      previewMessage(null, 'x', descriptor, value);
    expect(of(radius, 4)).toEqual({ type: 'set-theme-vars', settings: { x: 4 } });
    expect(of(color, '#ffffff')).toMatchObject({ settings: { x: '#ffffff' } });
    expect(of(color, '')).toMatchObject({ settings: { x: null } });
    expect(of({ kind: 'font', label: 'F' }, 'inter')).toBeNull();
    expect(of({ kind: 'image', label: 'I' }, { mediaId: 'm' })).toBeNull();
    expect(of(text, 'x')).toBeNull();
  });

  it('finds the settings the API refused', () => {
    const error = problem(422, {
      code: 'validation_error',
      errors: [
        { path: 'document.sections.hero.settings.height', code: 'too_big', message: 'Too big.' },
        { path: 'document.sections.hero.settings.image.mediaId', code: 'x', message: 'Gone.' },
        { path: 'document.sections[2].settings.height', code: 'x', message: 'No.' },
        { path: 'document.sections.hero.blocks.one.settings.title', code: 'x', message: 'Long.' },
      ],
    });
    expect(refusedSettings(error, ['document', 'sections', 'hero', 'settings'])).toEqual({
      height: 'Too big.',
      image: 'Gone.',
    });
    expect(refusedSettings(error, ['document', 'sections', '2', 'settings'])).toEqual({
      height: 'No.',
    });
    expect(refusedSettings(new Error('offline'), ['settings'])).toEqual({});
    expect(refusedSettings(undefined, ['settings'])).toEqual({});
  });
});
