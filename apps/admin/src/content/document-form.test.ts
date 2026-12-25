import { describe, expect, it } from 'vitest';

import type { Article } from '../api.ts';
import { articleFields, documentFieldOf, documentValues, pageBody } from './document-form.ts';

const ARTICLE = {
  title: 'Opening day',
  handle: 'opening-day',
  bodyHtml: '<p>Hi</p>',
  blogId: 'blog_1',
  publishedAt: '2026-12-24T17:00:30.000Z',
  templateSuffix: 'wide',
  seo: { title: null, description: 'About it' },
  authorName: 'Ada',
  excerpt: null,
  tags: ['Shop', 'Berlin'],
  image: { id: 'med_1', alt: null, image: null },
} as unknown as Article;

const BERLIN = 'Europe/Berlin';

describe('the form of a page or an article', () => {
  it('shows the time in the store’s time zone, and keeps it to the second', () => {
    const values = documentValues(ARTICLE, BERLIN);
    expect(values).toMatchObject({
      publishAt: '2026-12-24T18:00',
      visible: true,
      tags: 'Shop, Berlin',
      imageId: 'med_1',
      seoTitle: '',
    });
    const request = pageBody(values, { kept: ARTICLE.publishedAt, timeZone: BERLIN });
    expect(request).toMatchObject({
      ok: true,
      body: {
        publishedAt: ARTICLE.publishedAt,
        templateSuffix: 'wide',
        seo: { title: null, description: 'About it' },
      },
    });
    const later = { ...values, publishAt: '2026-12-25T08:00' };
    expect(pageBody(later, { kept: ARTICLE.publishedAt, timeZone: BERLIN })).toMatchObject({
      body: { publishedAt: '2026-12-25T07:00:00.000Z' },
    });
  });

  it('publishes at once without a time, and hides what is not visible', () => {
    const at = { kept: null, timeZone: BERLIN };
    const values = { ...documentValues(null, BERLIN), title: ' About ' };
    expect(pageBody(values, at)).toMatchObject({
      ok: true,
      body: { title: 'About', publishedAt: null, templateSuffix: null },
    });
    expect(pageBody({ ...values, visible: true }, at)).toMatchObject({ body: { published: true } });
    expect(pageBody({ ...values, title: '', visible: true, publishAt: 'x' }, at)).toEqual({
      ok: false,
      issues: [
        { path: 'title', code: 'required' },
        { path: 'publishAt', code: 'invalid_date' },
      ],
    });
  });

  it('reads tags as words between commas', () => {
    const values = { ...documentValues(null, BERLIN), tags: ' a, ,b c ,' };
    expect(articleFields(values)).toEqual({
      authorName: null,
      excerpt: null,
      tags: ['a', 'b c'],
      imageId: null,
    });
  });

  it('finds the field an issue is about', () => {
    expect(
      ['handle', 'tags[2]', 'seo.title', 'seo.description', 'publishedAt', 'other'].map(
        documentFieldOf,
      ),
    ).toEqual(['handle', 'tags', 'seoTitle', 'seoDescription', 'publishAt', null]);
  });
});
