// Whether the live checkout is still the page we made (P7.8.5; PCI DSS 6.4.3 and 11.6.1): asked
// after every deployment and every day. What is read is what a shopper's browser gets, after the
// edge, so a script that somebody added on the way, or a header that was weakened, shows here.
import { createHash } from 'node:crypto';

import type { Page } from './purchase.ts';

/** What the policy may say, and nothing else (`policyOf` of the storefront's `page-parts.ts`). */
const DIRECTIVES: Readonly<Record<string, RegExp>> = {
  'default-src': /^'none'$/,
  'style-src': /^'sha256-[\w+/=]+'$/,
  'script-src': /^'sha256-[\w+/=]+'$/,
  // Pictures of the products and the logo; they run nothing.
  'img-src': /^(?:'self'|https:\/\/[\w.:-]+)(?: (?:'self'|https:\/\/[\w.:-]+))*$/,
  'font-src': /^'self'$/,
  'form-action': /^'self'$/,
  'frame-src': /^'self'$/,
  'base-uri': /^'none'$/,
  'frame-ancestors': /^'none'$/,
};
const REQUIRED = ['default-src', 'style-src', 'form-action', 'base-uri', 'frame-ancestors'];
const HEADERS: Readonly<Record<string, RegExp>> = {
  'cache-control': /\bno-store\b/,
  'strict-transport-security': /max-age=\d{7,}/,
  'x-content-type-options': /^nosniff$/,
};

/** What is wrong with it; empty when nothing is. */
export function checkoutProblems({ headers, html }: Pick<Page, 'headers' | 'html'>): string[] {
  const problems: string[] = [];
  const policy = headers.get('content-security-policy') ?? '';
  const directives = new Map(
    policy
      .split(';')
      .map((directive) => directive.trim())
      .filter((directive) => directive !== '')
      .map((directive) => {
        const [name = '', ...values] = directive.split(/\s+/);
        return [name.toLowerCase(), values.join(' ')] as const;
      }),
  );
  for (const name of REQUIRED) {
    if (!directives.has(name)) problems.push(`the policy has no ${name}`);
  }
  for (const [name, value] of directives) {
    if (DIRECTIVES[name]?.test(value) !== true) problems.push(`the policy says ${name} ${value}`);
  }
  for (const [name, expected] of Object.entries(HEADERS)) {
    const value = headers.get(name);
    if (value === null || !expected.test(value)) {
      problems.push(`${name} is ${value ?? 'missing'}`);
    }
  }
  const allowed = directives.get('script-src') ?? '';
  for (const [, attributes = '', script = ''] of html.matchAll(
    /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,
  )) {
    const hash = createHash('sha256').update(script).digest('base64');
    if (/\bsrc\s*=/i.test(attributes)) problems.push(`a script is loaded:${attributes}`);
    else if (!allowed.includes(`'sha256-${hash}'`)) problems.push('a script is not the page’s own');
  }
  for (const [form] of html.matchAll(/<form\b[^>]*>/gi)) {
    const action = /\baction\s*=\s*["']?([^"'\s>]*)/i.exec(form)?.[1] ?? '';
    if (action !== '' && !/^\/(?!\/)/.test(action)) problems.push(`a form goes to ${action}`);
  }
  return problems;
}
