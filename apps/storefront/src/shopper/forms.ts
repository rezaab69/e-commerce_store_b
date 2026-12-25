// The contact form and the newsletter sign-up of a store's pages (CNT-006), on the store's own host.
// Only a page of the store itself may post them; what fills in the field no shopper sees is dropped
// and told that it was sent, so that a program learns nothing from it; and the API limits how many
// one address and one store send. A page's script is answered with the outcome, a browser without
// one with a page of its own.
import { ApiError, type ApiClient } from '@sb/api-client';
import type { STOREFRONT_FORM_ROUTES } from '@sb/contracts';
import {
  HONEYPOT_FIELD,
  type ShopperFormName,
  type ShopperFormOutcome,
} from '@sb/theme-sdk/runtime';

import { bodyOf } from '../render/request-body.ts';
import { markup } from './html.ts';
import { doneNotice, type PageLook, pageResponse, problemNotice } from './page-parts.ts';
import { isSameOrigin } from './same-origin.ts';

export type FormsApi = ApiClient<typeof STOREFRONT_FORM_ROUTES>;

/** The longest message with a name and an address, percent-encoded in UTF-8. */
const MAX_BODY_BYTES = 64 * 1_024;

const STATUS: Readonly<Record<ShopperFormOutcome, number>> = {
  sent: 200,
  invalid: 422,
  limited: 429,
  failed: 503,
};

export interface FormScope {
  readonly request: Request;
  readonly api: FormsApi;
  /** The look of the page that answers a browser without scripts. */
  readonly look: () => Promise<PageLook | null>;
  readonly onFailure: (error: unknown) => void;
}

async function send(
  { api, onFailure }: FormScope,
  form: ShopperFormName,
  fields: URLSearchParams,
): Promise<ShopperFormOutcome> {
  if ((fields.get(HONEYPOT_FIELD) ?? '') !== '') return 'sent';
  const field = (name: string) => fields.get(name)?.trim() ?? '';
  try {
    if (form === 'contact') {
      const body = { name: field('name'), email: field('email'), message: field('message') };
      await api.submitContactForm({ body });
    } else {
      await api.subscribeToNewsletter({ body: { email: field('email') } });
    }
    return 'sent';
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 422 || error.status === 400) return 'invalid';
      if (error.status === 429) return 'limited';
    }
    onFailure(error);
    return 'failed';
  }
}

/** The page of the store the form was on, if the browser names it; else the home page. */
function pageOf({ headers, url }: Request): string {
  const referrer = headers.get('referer');
  if (referrer === null || !URL.canParse(referrer)) return '/';
  const page = new URL(referrer);
  const host = headers.get('host') ?? new URL(url).host;
  return page.host === host ? `${page.pathname}${page.search}` : '/';
}

function outcomePage(
  look: PageLook,
  form: ShopperFormName,
  outcome: ShopperFormOutcome,
  back: string,
): Response {
  const { t } = look;
  const message = t(
    outcome === 'sent' ? `storefront.forms.${form}Sent` : `storefront.forms.${outcome}`,
  );
  const title = t(`storefront.forms.${form}Title`);
  return pageResponse(
    look,
    {
      title,
      content: markup`<h1>${title}</h1>
${outcome === 'sent' ? doneNotice(message) : problemNotice(message)}
<p><a class="link" href="${back}">${t('storefront.forms.back')}</a></p>`,
    },
    STATUS[outcome],
  );
}

export async function formResponse(scope: FormScope, form: ShopperFormName): Promise<Response> {
  const { request } = scope;
  const { headers } = request;
  const plain = (status: number) =>
    new Response(null, { status, headers: { 'cache-control': 'private, no-store' } });
  if (!isSameOrigin(headers)) return plain(403);
  if (!(headers.get('content-type') ?? '').startsWith('application/x-www-form-urlencoded')) {
    return plain(415);
  }
  const sent = await bodyOf(request, MAX_BODY_BYTES);
  if (sent === null) return plain(413);
  const outcome = await send(scope, form, new URLSearchParams(sent));
  if ((headers.get('accept') ?? '').includes('application/json')) {
    return Response.json(
      { outcome },
      { status: STATUS[outcome], headers: { 'cache-control': 'private, no-store' } },
    );
  }
  const look = await scope.look();
  return look === null ? plain(404) : outcomePage(look, form, outcome, pageOf(request));
}
