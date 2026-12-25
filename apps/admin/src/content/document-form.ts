// The values of a page's or an article's form (CNT-002, CNT-003): dates in the store's time zone
// (NFR-I18N-03), tags as one line of words, and the request the API takes.
import { dateTimeInputOf, parseDateTimeInput } from '@sb/i18n';

import type { Article, Page } from '../api.ts';
import { suffixOf, type TemplateChoice, templateChoiceOf } from '../themes/template-field.tsx';

export interface DocumentValues {
  readonly title: string;
  readonly handle: string;
  readonly bodyHtml: string;
  readonly visible: boolean;
  /** `2026-12-24T18:00` in the store's time zone; empty for the present. */
  readonly publishAt: string;
  readonly template: TemplateChoice;
  readonly seoTitle: string;
  readonly seoDescription: string;
  /** Articles only. */
  readonly authorName: string;
  readonly excerpt: string;
  readonly tags: string;
  readonly imageId: string | null;
}

export function documentValues(document: Page | Article | null, timeZone: string): DocumentValues {
  const publishedAt = document?.publishedAt ?? null;
  const article = document !== null && 'blogId' in document ? document : null;
  return {
    title: document?.title ?? '',
    handle: document?.handle ?? '',
    bodyHtml: document?.bodyHtml ?? '',
    visible: publishedAt !== null,
    publishAt: publishedAt === null ? '' : dateTimeInputOf(new Date(publishedAt), timeZone),
    template: templateChoiceOf(document?.templateSuffix ?? null),
    seoTitle: document?.seo.title ?? '',
    seoDescription: document?.seo.description ?? '',
    authorName: article?.authorName ?? '',
    excerpt: article?.excerpt ?? '',
    tags: article?.tags.join(', ') ?? '',
    imageId: article?.image?.id ?? null,
  };
}

interface DocumentIssue {
  readonly path: keyof DocumentValues;
  readonly code: 'required' | 'invalid_date';
}

const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** When it is shown: the same instant while its field is not touched, whose text has no seconds. */
function publishing(
  { visible, publishAt }: DocumentValues,
  kept: string | null,
  timeZone: string,
): { readonly publishedAt: string | null } | { readonly published: true } | null {
  if (!visible) return { publishedAt: null };
  if (publishAt.trim() === '') return { published: true };
  if (kept !== null && dateTimeInputOf(new Date(kept), timeZone) === publishAt) {
    return { publishedAt: kept };
  }
  const instant = parseDateTimeInput(publishAt, timeZone);
  return instant === null ? null : { publishedAt: instant.toISOString() };
}

interface PageBody {
  readonly title: string;
  readonly handle?: string;
  readonly bodyHtml: string;
  readonly templateSuffix: string | null;
  readonly seo: { readonly title: string | null; readonly description: string | null };
  readonly publishedAt?: string | null;
  readonly published?: true;
}

type DocumentRequest =
  | { readonly ok: true; readonly body: PageBody }
  | { readonly ok: false; readonly issues: readonly DocumentIssue[] };

export function pageBody(
  values: DocumentValues,
  { kept, timeZone }: { readonly kept: string | null; readonly timeZone: string },
): DocumentRequest {
  const issues: DocumentIssue[] = [];
  if (values.title.trim() === '') issues.push({ path: 'title', code: 'required' });
  const shown = publishing(values, kept, timeZone);
  if (shown === null) issues.push({ path: 'publishAt', code: 'invalid_date' });
  if (issues.length > 0 || shown === null) return { ok: false, issues };
  const handle = values.handle.trim();
  return {
    ok: true,
    body: {
      title: values.title.trim(),
      ...(handle === '' ? {} : { handle }),
      bodyHtml: values.bodyHtml,
      templateSuffix: suffixOf(values.template),
      seo: { title: orNull(values.seoTitle), description: orNull(values.seoDescription) },
      ...shown,
    },
  };
}

/** What an article has besides a page's fields. */
export function articleFields(values: DocumentValues): {
  readonly authorName: string | null;
  readonly excerpt: string | null;
  readonly tags: string[];
  readonly imageId: string | null;
} {
  return {
    authorName: orNull(values.authorName),
    excerpt: orNull(values.excerpt),
    tags: values.tags
      .split(',')
      .map((tag) => tag.trim())
      .filter((tag) => tag !== ''),
    imageId: values.imageId,
  };
}

/** The field of the form that an issue of the API is about; `null` when it has none. */
export function documentFieldOf(path: string): keyof DocumentValues | null {
  if (path === 'title' || path === 'handle' || path === 'bodyHtml') return path;
  if (path === 'excerpt' || path === 'authorName' || path === 'imageId') return path;
  if (path.startsWith('tags')) return 'tags';
  if (path === 'seo.title') return 'seoTitle';
  if (path === 'seo.description') return 'seoDescription';
  return path === 'publishedAt' ? 'publishAt' : null;
}
