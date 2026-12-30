import { describe, expect, it } from 'vitest';

import { s, type SettingDescriptor } from './settings.ts';
import { checkValue, isResourceId, type ValueContext } from './values.ts';

const SUFFIX = '01h455vb4pex5vsknk084sn02q';
const MEDIA = `med_${SUFFIX}`;
const PRODUCT = `prod_${SUFFIX}`;
const COLLECTION = `col_${SUFFIX}`;
const NONE: ValueContext = { colorSchemes: null };

function check(descriptor: SettingDescriptor, value: unknown, context = NONE) {
  return checkValue(descriptor, value, context)?.code ?? null;
}

describe('checkValue', () => {
  it('checks text against its kind and maximum length', () => {
    expect(check(s.text({ label: 'T' }), 'Hello')).toBeNull();
    expect(check(s.text({ label: 'T' }), 'x'.repeat(500))).toBeNull();
    expect(check(s.text({ label: 'T' }), 'x'.repeat(501))).toBe('too_long');
    expect(checkValue(s.text({ label: 'T', maxLength: 3 }), 'abcd', NONE)).toEqual({
      code: 'too_long',
      params: { maximum: 3 },
    });
    expect(check(s.textarea({ label: 'T' }), 'x'.repeat(5_000))).toBeNull();
    expect(check(s.richtext({ label: 'T' }), 3)).toBe('invalid_type');
    expect(check(s.html({ label: 'T' }), null)).toBe('invalid_type');
  });

  it('checks numbers against bounds and steps', () => {
    const range = s.range({ label: 'R', min: 0, max: 1, step: 0.1, default: 0.5 });
    expect(check(range, 0.3)).toBeNull();
    expect(check(range, 0.1 + 0.2)).toBeNull();
    expect(check(range, 0.35)).toBe('not_on_step');
    expect(checkValue(range, -0.1, NONE)).toEqual({ code: 'too_small', params: { minimum: 0 } });
    expect(checkValue(range, 1.1, NONE)).toEqual({ code: 'too_big', params: { maximum: 1 } });
    expect(check(range, Number.NaN)).toBe('invalid_type');
    expect(check(range, Number.POSITIVE_INFINITY)).toBe('invalid_type');
    expect(check(range, '0.5')).toBe('invalid_type');
    const free = s.number({ label: 'N' });
    expect(check(free, -1_000.25)).toBeNull();
    expect(check(s.number({ label: 'N', step: 2 }), 3)).toBe('not_on_step');
  });

  it('checks checkboxes, choices and scales', () => {
    expect(check(s.checkbox({ label: 'C' }), false)).toBeNull();
    expect(check(s.checkbox({ label: 'C' }), 'true')).toBe('invalid_type');
    const select = s.select({ label: 'S', options: ['a', { value: 'b', label: 'B' }] });
    expect(check(select, 'b')).toBeNull();
    expect(check(select, 'B')).toBe('not_an_option');
    expect(check(select, 1)).toBe('invalid_type');
    expect(check(s.alignment({ label: 'A' }), 'end')).toBeNull();
    expect(check(s.alignment({ label: 'A' }), 'right')).toBe('not_an_option');
    expect(check(s.spacing({ label: 'P' }), '2xl')).toBeNull();
    expect(check(s.spacing({ label: 'P' }), 12)).toBe('invalid_type');
  });

  it('checks colors, color schemes and fonts', () => {
    expect(check(s.color({ label: 'C' }), '#1D4ED8')).toBeNull();
    expect(check(s.color({ label: 'C' }), '#1d4ed880')).toBeNull();
    expect(check(s.color({ label: 'C' }), '#fff')).toBe('invalid_format');
    expect(check(s.color({ label: 'C' }), 'red')).toBe('invalid_format');
    expect(check(s.color({ label: 'C' }), 0xffffff)).toBe('invalid_type');
    const scheme = s.colorScheme({ label: 'S' });
    expect(check(scheme, 'scheme-2')).toBeNull();
    expect(check(scheme, 'Scheme 2')).toBe('invalid_format');
    expect(check(scheme, 'scheme-3', { colorSchemes: ['scheme-1', 'scheme-2'] })).toBe(
      'not_an_option',
    );
    expect(check(scheme, 'scheme-2', { colorSchemes: ['scheme-1', 'scheme-2'] })).toBeNull();
    expect(check(scheme, 2)).toBe('invalid_type');
    expect(check(s.font({ label: 'F' }), 'inter')).toBeNull();
    expect(check(s.font({ label: 'F' }), 'Inter, sans-serif')).toBe('invalid_format');
    expect(check(s.font({ label: 'F' }), null)).toBe('invalid_type');
    // Only the curated catalog's fonts (P3.8.5).
    expect(check(s.font({ label: 'F' }), 'comic-sans')).toBe('not_an_option');
    expect(check(s.font({ label: 'F' }), 'system-serif')).toBeNull();
  });

  it('checks images: a library identifier, alt text and a focal point', () => {
    const image = s.image({ label: 'I' });
    expect(check(image, { mediaId: MEDIA })).toBeNull();
    expect(
      check(image, { mediaId: MEDIA, alt: 'A lamp', focalPoint: { x: 0.5, y: 1 } }),
    ).toBeNull();
    expect(check(image, MEDIA)).toBe('invalid_type');
    expect(checkValue(image, { mediaId: PRODUCT }, NONE)).toEqual({
      code: 'invalid_format',
      path: ['mediaId'],
    });
    expect(checkValue(image, { mediaId: MEDIA, url: 'https://x' }, NONE)).toEqual({
      code: 'unknown_key',
      path: ['url'],
    });
    expect(checkValue(image, { mediaId: MEDIA, alt: 1 }, NONE)?.path).toEqual(['alt']);
    expect(checkValue(image, { mediaId: MEDIA, alt: 'x'.repeat(513) }, NONE)).toMatchObject({
      code: 'too_long',
      path: ['alt'],
    });
    expect(checkValue(image, { mediaId: MEDIA, focalPoint: [0, 0] }, NONE)).toEqual({
      code: 'invalid_type',
      path: ['focalPoint'],
    });
    expect(checkValue(image, { mediaId: MEDIA, focalPoint: { x: 0, y: 0, z: 0 } }, NONE)).toEqual({
      code: 'unknown_key',
      path: ['focalPoint', 'z'],
    });
    expect(checkValue(image, { mediaId: MEDIA, focalPoint: { x: 0, y: 1.5 } }, NONE)).toMatchObject(
      { code: 'too_big', path: ['focalPoint', 'y'] },
    );
  });

  it('accepts a block of an app by the app and the block’s handle', () => {
    const block = s.appBlock({ label: 'B' });
    expect(check(block, 'app_01h455vb4pex5vsknk084sn02q/size-guide')).toBeNull();
    for (const wrong of [
      'app_1/size-guide',
      'app_01h455vb4pex5vsknk084sn02q',
      'https://a.example',
    ]) {
      expect(check(block, wrong)).toBe('invalid_format');
    }
    expect(check(block, 1)).toBe('invalid_type');
  });

  it('accepts videos only over https from allowed hosts', () => {
    const video = s.videoUrl({ label: 'V' });
    expect(check(video, 'https://www.youtube.com/watch?v=abc')).toBeNull();
    expect(check(video, 'https://vimeo.com/1')).toBeNull();
    expect(check(video, 'http://www.youtube.com/watch?v=abc')).toBe('invalid_format');
    expect(check(video, 'https://videos.example.com/1')).toBe('host_not_allowed');
    expect(check(video, 'not a url')).toBe('invalid_format');
    expect(check(video, `https://youtu.be/${'x'.repeat(2_048)}`)).toBe('invalid_format');
    expect(check(video, 1)).toBe('invalid_type');
  });

  it('checks links: safe addresses, fixed pages and resources', () => {
    const link = s.link({ label: 'L' });
    for (const url of [
      'https://example.com/a',
      'http://example.com',
      'mailto:a@example.com',
      'tel:+4930123',
      '/pages/about?x=1#y',
    ]) {
      expect(check(link, { type: 'url', url })).toBeNull();
    }
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,x',
      '//evil.example',
      '/\\evil.example',
      'about blank',
      `/${'x'.repeat(2_048)}`,
    ]) {
      expect(checkValue(link, { type: 'url', url }, NONE)).toEqual({
        code: 'invalid_format',
        path: ['url'],
      });
    }
    expect(checkValue(link, { type: 'url', url: 1 }, NONE)).toEqual({
      code: 'invalid_type',
      path: ['url'],
    });
    expect(check(link, { type: 'url', url: '/a', id: PRODUCT })).toBe('unknown_key');
    expect(check(link, { type: 'home' })).toBeNull();
    expect(check(link, { type: 'search', id: PRODUCT })).toBe('unknown_key');
    expect(check(link, { type: 'product', id: PRODUCT })).toBeNull();
    expect(check(link, { type: 'collection', id: COLLECTION, url: '/' })).toBe('unknown_key');
    expect(checkValue(link, { type: 'collection', id: PRODUCT }, NONE)).toEqual({
      code: 'invalid_format',
      path: ['id'],
    });
    expect(checkValue(link, { type: 'checkout' }, NONE)).toEqual({
      code: 'not_an_option',
      path: ['type'],
    });
    expect(check(link, '/a')).toBe('invalid_type');
  });

  it('checks references and lists of them', () => {
    expect(check(s.product({ label: 'P' }), PRODUCT)).toBeNull();
    expect(check(s.product({ label: 'P' }), COLLECTION)).toBe('invalid_format');
    expect(check(s.menu({ label: 'M' }), { id: 'menu' })).toBe('invalid_type');
    const list = s.productList({ label: 'L', max: 2 });
    expect(check(list, [PRODUCT])).toBeNull();
    expect(check(list, PRODUCT)).toBe('invalid_type');
    expect(
      checkValue(list, [PRODUCT, `prod_${'1'.repeat(26)}`, `prod_${'2'.repeat(26)}`], NONE),
    ).toEqual({ code: 'too_many', params: { maximum: 2 } });
    expect(checkValue(list, [PRODUCT, PRODUCT], NONE)).toEqual({ code: 'duplicate', path: [1] });
    expect(checkValue(list, [PRODUCT, 'prod_x'], NONE)).toEqual({
      code: 'invalid_format',
      path: [1],
    });
    expect(check(s.collectionList({ label: 'C' }), [COLLECTION])).toBeNull();
  });
});

describe('isResourceId', () => {
  it('recognizes the TypeIDs of each kind', () => {
    expect(isResourceId('media', MEDIA)).toBe(true);
    expect(isResourceId('product', `prod_8${'0'.repeat(25)}`)).toBe(false);
    expect(isResourceId('product', `prod_${SUFFIX.toUpperCase()}`)).toBe(false);
    expect(isResourceId('page', `page_${SUFFIX}`)).toBe(true);
    expect(isResourceId('blog', 3)).toBe(false);
  });
});
