import {
  SETTING_ALIGNMENTS,
  SETTING_KINDS,
  SETTING_SPACINGS,
  SETTING_VIDEO_HOSTS,
  SettingDescriptor,
} from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import {
  ALIGNMENTS,
  RESOURCE_LIST_MAX,
  s,
  type SettingDescriptor as Declared,
  SPACING_SCALE,
  TEXT_MAX_LENGTHS,
  VIDEO_HOSTS,
} from './settings.ts';

describe('setting builders', () => {
  it('declare plain, frozen descriptors', () => {
    const heading = s.text({ label: 'Heading', default: 'Hello', group: 'content' });
    expect(heading).toEqual({
      kind: 'text',
      label: 'Heading',
      default: 'Hello',
      group: 'content',
      maxLength: 500,
    });
    expect(Object.isFrozen(heading)).toBe(true);
    expect(JSON.parse(JSON.stringify(heading))).toEqual(heading);
  });

  it('give each kind of text its maximum length, unless the theme sets one', () => {
    expect(s.textarea({ label: 'T' }).maxLength).toBe(TEXT_MAX_LENGTHS.textarea);
    expect(s.richtext({ label: 'T' }).maxLength).toBe(20_000);
    expect(s.html({ label: 'T' }).maxLength).toBe(50_000);
    expect(s.text({ label: 'T', maxLength: 80 }).maxLength).toBe(80);
  });

  it('give settings that always hold a value their default', () => {
    expect(s.checkbox({ label: 'C' }).default).toBe(false);
    expect(s.checkbox({ label: 'C', default: true }).default).toBe(true);
    expect(s.alignment({ label: 'A' }).default).toBe('start');
    expect(s.spacing({ label: 'S' }).default).toBe('md');
    expect(s.range({ label: 'R', min: 0, max: 4, default: 2 }).step).toBe(1);
    expect(s.productList({ label: 'P' }).max).toBe(RESOURCE_LIST_MAX);
    expect(s.collectionList({ label: 'C', max: 6 })).toEqual({
      kind: 'collection_list',
      label: 'C',
      max: 6,
    });
  });

  it('normalize choice options, defaulting to the first', () => {
    expect(s.select({ label: 'S', options: ['a', { value: 'b', label: 'Bee' }] })).toEqual({
      kind: 'select',
      label: 'S',
      options: [
        { value: 'a', label: 'a' },
        { value: 'b', label: 'Bee' },
      ],
      default: 'a',
    });
    expect(s.segmented({ label: 'S', options: ['x', 'y'], default: 'y' }).default).toBe('y');
  });

  it('declare tokens, media, links and references by kind', () => {
    expect(s.number({ label: 'N', min: 1 })).toEqual({ kind: 'number', label: 'N', min: 1 });
    expect(s.color({ label: 'C', default: '#000000' }).kind).toBe('color');
    expect(s.colorScheme({ label: 'C' }).kind).toBe('color_scheme');
    expect(s.font({ label: 'F' }).kind).toBe('font');
    expect(s.image({ label: 'I' }).kind).toBe('image');
    expect(s.videoUrl({ label: 'V' }).kind).toBe('video_url');
    expect(s.link({ label: 'L' }).kind).toBe('link');
    expect(s.appBlock({ label: 'B' }).kind).toBe('app_block');
    expect(
      [s.product, s.collection, s.page, s.blog, s.menu].map((build) => build({ label: 'R' }).kind),
    ).toEqual(['product', 'collection', 'page', 'blog', 'menu']);
  });
});

describe('setting descriptors and the contracts', () => {
  it('declares every kind the admin’s settings form reads, readable by its contract (P3.6.3)', () => {
    const visibleIf = { setting: 'show', equals: true } as const;
    const declared: readonly Declared[] = [
      s.text({ label: 'a', default: 'x', info: 'i', group: 'g', visibleIf }),
      s.textarea({ label: 'a' }),
      s.richtext({ label: 'a', default: '<p>x</p>' }),
      s.html({ label: 'a' }),
      s.css({ label: 'a' }),
      s.dateTime({ label: 'a' }),
      s.number({ label: 'a', min: 0, max: 9, step: 1, default: 1 }),
      s.range({ label: 'a', min: 0, max: 9, unit: 'px', default: 1 }),
      s.checkbox({ label: 'a' }),
      s.select({ label: 'a', options: ['x', { value: 'y', label: 'Y' }] }),
      s.segmented({ label: 'a', options: ['x'] }),
      s.color({ label: 'a', default: '#ffffff' }),
      s.colorScheme({ label: 'a' }),
      s.font({ label: 'a' }),
      s.alignment({ label: 'a' }),
      s.spacing({ label: 'a' }),
      s.image({ label: 'a' }),
      s.videoUrl({ label: 'a' }),
      s.link({ label: 'a' }),
      s.product({ label: 'a' }),
      s.collection({ label: 'a' }),
      s.page({ label: 'a' }),
      s.blog({ label: 'a' }),
      s.menu({ label: 'a' }),
      s.productList({ label: 'a' }),
      s.collectionList({ label: 'a', max: 4 }),
      s.appBlock({ label: 'a' }),
    ];

    expect(declared.map(({ kind }) => kind).toSorted()).toEqual([...SETTING_KINDS].toSorted());
    expect([SETTING_ALIGNMENTS, SETTING_SPACINGS, SETTING_VIDEO_HOSTS]).toEqual([
      ALIGNMENTS,
      SPACING_SCALE,
      VIDEO_HOSTS,
    ]);
    for (const descriptor of declared) {
      expect(SettingDescriptor.parse(JSON.parse(JSON.stringify(descriptor)))).toEqual(descriptor);
    }
  });
});
