// The page on which a shopper reviews what they bought (CAT-011; P6.8.2), on the store's own host. The
// address of the order is the proof, as it is of the order's page, so nobody signs in; what is
// written goes to the store, which may read it first. One form for each product, without a script.
import { ApiError } from '@sb/api-client';
import {
  REVIEW_AUTHOR_MAX_LENGTH,
  REVIEW_BODY_MAX_LENGTH,
  REVIEW_TITLE_MAX_LENGTH,
} from '@sb/contracts';

import type { ReviewsApi } from '../data/reviews-api.ts';
import { bodyOf } from '../render/request-body.ts';
import { type Html, markup } from './html.ts';
import {
  doneNotice,
  field,
  type FieldErrors,
  type FormValues,
  type PageLook,
  pageResponse,
  problemNotice,
} from './page-parts.ts';
import { isSameOrigin } from './same-origin.ts';

/** The longest texts, four bytes a character and escaped for the form. */
const MAX_BODY_BYTES = 64 * 1_024;
const RATINGS = [5, 4, 3, 2, 1] as const;

const STYLE = `
fieldset{margin:0 0 1rem;padding:0;border:0;min-inline-size:0}
legend{margin-block-end:.25rem;padding:0;font-weight:600}
.stars{display:flex;flex-wrap:wrap;gap:.25rem 1rem}
.stars label{display:flex;align-items:center;gap:.5rem;min-block-size:2.75rem;margin:0;font-weight:400}
.stars input{inline-size:1.25rem;min-block-size:0;block-size:1.25rem;padding:0;accent-color:var(--accent)}
textarea{inline-size:100%;min-block-size:8rem;padding:.5rem .75rem;border:1px solid var(--border);
border-radius:var(--radius);background:var(--bg);color:var(--fg);font:inherit}
.product{display:flex;align-items:center;gap:1rem;margin-block-end:1rem}
.product h2{margin:0}
.product img{inline-size:4rem;block-size:4rem;object-fit:cover;border-radius:var(--radius)}
.preline{white-space:pre-line}
`;

type Item = Awaited<ReturnType<ReviewsApi['listOrderReviews']>>['data'][number];

export interface ReviewsScope {
  readonly request: Request;
  readonly orderToken: string;
  readonly api: ReviewsApi;
  readonly look: PageLook;
  readonly onFailure: (error: unknown) => void;
}

/** What was typed into the form of one product, and what is wrong with it. */
interface Refused {
  readonly productId: string;
  readonly values: FormValues;
  readonly errors: FieldErrors;
  readonly notice: string | null;
}

const plain = (status: number, headers: Readonly<Record<string, string>> = {}): Response =>
  new Response(null, { status, headers: { 'cache-control': 'private, no-store', ...headers } });

function notFound(look: PageLook): Response {
  const title = look.t('storefront.order.notFoundTitle');
  const content = markup`<h1>${title}</h1><p>${look.t('storefront.order.notFound')}</p>`;
  return pageResponse(look, { title, secret: true, content }, 404);
}

function valuesOf({ review }: Item): FormValues {
  return review === null
    ? {}
    : {
        rating: String(review.rating),
        title: review.title,
        body: review.body,
        authorName: review.authorName,
      };
}

function reviewForm({ t }: PageLook, item: Item, refused: Refused | null): Html {
  const { productId, title, image, review } = item;
  const errors: FieldErrors = refused?.errors ?? {};
  const values: FormValues = refused?.values ?? valuesOf(item);
  const notice = refused?.notice ?? null;
  const own = (name: string) => `${name}-${productId}`;
  const wrong = (name: string) =>
    errors[name] === undefined
      ? null
      : markup`<p class="error" id="${own(name)}-error">${errors[name]}</p>`;
  const text = (name: 'title' | 'authorName', maxLength: number, autocomplete: string) =>
    field({
      name,
      id: own(name),
      label: t(name === 'title' ? 'storefront.reviews.heading' : 'storefront.reviews.authorName'),
      value: values[name] ?? '',
      error: errors[name],
      autocomplete,
      maxLength,
      required: name === 'authorName',
    });
  return markup`<li class="card" id="${productId}">
<div class="product">${
    image === null
      ? null
      : markup`<img src="${image.url}" alt="" width="64" height="64" loading="lazy">`
  }<h2>${title}</h2></div>
${problemNotice(notice)}
${review?.status === 'pending' ? markup`<p class="hint">${t('storefront.reviews.waits')}</p>` : null}
<form method="post"><input type="hidden" name="productId" value="${productId}">
<fieldset${errors.rating === undefined ? null : markup` aria-describedby="${own('rating')}-error"`}>
<legend>${t('storefront.reviews.rating')}</legend>
<div class="stars">${RATINGS.map(
    (rating) =>
      markup`<label><input type="radio" name="rating" value="${rating}" required${
        values.rating === String(rating) ? markup` checked` : null
      }>${t('storefront.reviews.stars', { rating })}</label>`,
  )}</div>
${wrong('rating')}</fieldset>
<div class="fields">
${text('title', REVIEW_TITLE_MAX_LENGTH, 'off')}
<div class="wide"><label for="${own('body')}">${t('storefront.reviews.body')}</label>
<textarea id="${own('body')}" name="body" maxlength="${REVIEW_BODY_MAX_LENGTH}"${
    errors.body === undefined
      ? null
      : markup` aria-invalid="true" aria-describedby="${own('body')}-error"`
  }>${values.body ?? ''}</textarea>
${wrong('body')}</div>
${text('authorName', REVIEW_AUTHOR_MAX_LENGTH, 'nickname')}
</div>
<p class="hint">${t('storefront.reviews.nameHelp')}</p>
<div class="actions"><button type="submit">${t(
    review === null ? 'storefront.reviews.send' : 'storefront.reviews.change',
  )}</button></div></form></li>`;
}

function reviewsPage(
  look: PageLook,
  orderToken: string,
  items: readonly Item[],
  state: { readonly done?: Item | undefined; readonly refused?: Refused } = {},
): Response {
  const { t } = look;
  const { done, refused } = state;
  const title = t('storefront.reviews.title');
  const said =
    done === undefined
      ? null
      : t(`storefront.reviews.${done.review?.status === 'published' ? 'published' : 'sent'}`, {
          product: done.title,
        });
  return pageResponse(
    look,
    {
      title,
      style: STYLE,
      // The address opens the order.
      secret: true,
      images: items.flatMap(({ image }) => image?.url ?? []),
      content: markup`<h1>${title}</h1>
${doneNotice(said)}
<p>${t(items.length === 0 ? 'storefront.reviews.nothing' : 'storefront.reviews.intro')}</p>
<ul class="cards">${items.map((item) =>
        reviewForm(look, item, refused?.productId === item.productId ? refused : null),
      )}</ul>
<p><a class="link" href="/orders/${orderToken}">${t('storefront.reviews.backToOrder')}</a></p>`,
    },
    refused === undefined ? 200 : 422,
  );
}

/** What the API refused, in the store's language; `null` when it was about nothing typed here. */
function refusalOf({ t }: PageLook, error: unknown): Pick<Refused, 'errors' | 'notice'> | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 429) return { errors: {}, notice: t('storefront.reviews.tooMany') };
  if (error.status !== 422) return null;
  const names = (error.problem?.errors ?? []).map(({ path }) => path);
  return {
    notice: null,
    errors: {
      ...(names.includes('rating') ? { rating: t('storefront.reviews.chooseRating') } : {}),
      ...(names.includes('authorName') ? { authorName: t('storefront.account.required') } : {}),
      ...(names.includes('title') ? { title: t('storefront.account.invalidField') } : {}),
      ...(names.includes('body') ? { body: t('storefront.account.invalidField') } : {}),
    },
  };
}

export async function reviewsResponse(scope: ReviewsScope): Promise<Response> {
  const { request, orderToken, api, look, onFailure } = scope;
  const items = async () => (await api.listOrderReviews({ params: { orderToken } })).data;
  try {
    if (request.method !== 'POST') {
      const done = new URL(request.url).searchParams.get('done');
      const all = await items();
      return reviewsPage(look, orderToken, all, {
        done: all.find(({ productId, review }) => productId === done && review !== null),
      });
    }
    if (!isSameOrigin(request.headers)) return plain(403);
    const sent = await bodyOf(request, MAX_BODY_BYTES);
    if (sent === null) return plain(413);
    const values = Object.fromEntries(new URLSearchParams(sent)) as Record<
      string,
      string | undefined
    >;
    const { productId = '', rating = '', title = '', body = '', authorName = '' } = values;
    try {
      await api.writeReview({
        params: { orderToken, productId },
        // No star chosen is none, which is refused and said.
        body: { rating: Number(rating), title, body: body.replaceAll('\r\n', '\n'), authorName },
      });
    } catch (error) {
      const refusal = refusalOf(look, error);
      if (refusal === null) throw error;
      return reviewsPage(look, orderToken, await items(), {
        refused: { productId, values: { rating, title, body, authorName }, ...refusal },
      });
    }
    return plain(303, { location: `?done=${encodeURIComponent(productId)}` });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 400 || error.status === 404)) {
      return notFound(look);
    }
    onFailure(error);
    return plain(503, { 'retry-after': '30' });
  }
}
