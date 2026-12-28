// Before every page: an address without a language leads to the visitor's own, and each answer
// carries a content security policy with a nonce of its own (security §6).
import { type NextRequest, NextResponse } from 'next/server';

import { webEnv } from './env.ts';
import { inLocale, isLocale, preferredLocale } from './locales.ts';

/** The name of the header that the pages read the nonce and the path from. */
const NONCE_HEADER = 'x-nonce';

function policyOf(nonce: string): string {
  const development = webEnv().APP_ENV === 'development';
  return [
    "default-src 'self'",
    // React needs `eval` for its messages to developers, and for nothing else.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' ${development ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const [, first] = pathname.split('/');
  if (!isLocale(first)) {
    const locale = preferredLocale(request.headers.get('accept-language'));
    // Next.js needs a whole address here, and sends one of this site as a relative one, which holds
    // behind any proxy.
    return new NextResponse(null, {
      status: 307,
      headers: {
        location: new URL(`${inLocale(pathname, locale)}${search}`, request.url).href,
        'cache-control': 'no-store',
        vary: 'accept-language',
      },
    });
  }
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64');
  const policy = policyOf(nonce);
  const headers = new Headers(request.headers);
  headers.set(NONCE_HEADER, nonce);
  headers.set('content-security-policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', policy);
  response.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  response.headers.set('x-content-type-options', 'nosniff');
  response.headers.set(
    'permissions-policy',
    'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
  );
  return response;
}

export const config = {
  // Not for files, the health check, the counts, or what search engines ask for by its name.
  matcher: [
    '/((?!_next/|healthz|arrivals|developers-openapi/|robots\\.txt|sitemap\\.xml|.*\\.[a-z0-9]{2,5}$).*)',
  ],
};
