// The page behind the link at the end of a marketing email (MKT-003; P6.1.4), on the store's own
// host: what the customer is sent, and a button that changes it. The link's token is the proof, so
// nobody signs in, and opening the page changes nothing, since mail scanners open links. A mail
// program's own "unsubscribe" posts to the same address (RFC 8058): from nowhere, with a body that
// says so, and it can only withdraw.
import { ApiError } from '@sb/api-client';
import { MARKETING_TOKEN_PATTERN } from '@sb/contracts';

import type { PreferencesApi } from '../data/preferences-api.ts';
import { bodyOf } from '../render/request-body.ts';
import { markup } from './html.ts';
import { doneNotice, type PageLook, pageResponse } from './page-parts.ts';
import { isSameOrigin } from './same-origin.ts';

const MAX_BODY_BYTES = 1_024;

/** What a mail program posts for its reader. */
const ONE_CLICK = 'List-Unsubscribe=One-Click';

export interface PreferencesScope {
  readonly request: Request;
  readonly token: string;
  readonly api: PreferencesApi;
  readonly look: PageLook;
  readonly onFailure: (error: unknown) => void;
}

const plain = (status: number, headers: Readonly<Record<string, string>> = {}): Response =>
  new Response(null, { status, headers: { 'cache-control': 'private, no-store', ...headers } });

function notFound(look: PageLook): Response {
  const { t } = look;
  const title = t('storefront.preferences.notFoundTitle');
  return pageResponse(
    look,
    {
      title,
      secret: true,
      content: markup`<h1>${title}</h1>
<p>${t('storefront.preferences.notFound')}</p>`,
    },
    404,
  );
}

function preferencesPage(
  look: PageLook,
  { email, marketing }: { readonly email: string; readonly marketing: boolean },
  done: boolean,
): Response {
  const { t, storeName: store } = look;
  const title = t('storefront.preferences.title');
  const change = marketing ? 'off' : 'on';
  return pageResponse(look, {
    title,
    // The address is the proof of who the reader is.
    secret: true,
    content: markup`<h1>${title}</h1>
${doneNotice(done ? t(`storefront.preferences.${marketing ? 'subscribed' : 'unsubscribed'}`, { store }) : null)}
<p>${t(`storefront.preferences.${marketing ? 'isOn' : 'isOff'}`, { store, email })}</p>
<p>${t('storefront.preferences.orders')}</p>
<form method="post"><input type="hidden" name="marketing" value="${change}">
<div class="actions"><button type="submit">${t(
      `storefront.preferences.${marketing ? 'unsubscribe' : 'subscribe'}`,
    )}</button></div></form>`,
  });
}

export async function preferencesResponse(scope: PreferencesScope): Promise<Response> {
  const { request, token, api, look, onFailure } = scope;
  if (!MARKETING_TOKEN_PATTERN.test(token)) return notFound(look);
  const params = { token };
  try {
    if (request.method !== 'POST') {
      const done = new URL(request.url).searchParams.has('done');
      return preferencesPage(look, await api.getEmailPreferences({ params }), done);
    }
    const sent = await bodyOf(request, MAX_BODY_BYTES);
    if (sent === null) return plain(413);
    if (sent.includes(ONE_CLICK)) {
      await api.updateEmailPreferences({ params, body: { marketing: false } });
      return plain(200);
    }
    if (!isSameOrigin(request.headers)) return plain(403);
    const marketing = new URLSearchParams(sent).get('marketing') === 'on';
    await api.updateEmailPreferences({ params, body: { marketing } });
    return plain(303, { location: '?done=1' });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return notFound(look);
    onFailure(error);
    return plain(503, { 'retry-after': '30' });
  }
}
