// What the first-party pages of a shopper share (storefront §10; P4.3.4, P4.7.5), of their account
// and of the checkout: they take the published theme's colors, fonts and shape, and never its
// sections, its code or anyone's script. Every form works without a script, and the
// content-security policy allows only what the page itself holds, by its hash.
import { createHash } from 'node:crypto';

import {
  CUSTOMER_NAME_MAX_LENGTH,
  CUSTOMER_PHONE_MAX_LENGTH,
  type CheckoutAddress,
  type PolicyType,
} from '@sb/contracts';
import { addressFormat, type AddressFormat, addressLines } from '@sb/core/addresses';
import { countryOptions, type Formatters, supportedLocale, textDirection } from '@sb/i18n';
import type { z } from 'zod';

import type { Translator } from '../i18n.ts';
import { POLICY_TITLES, policyPath } from '../render/policies.ts';
import { Html, markup } from './html.ts';

/** A person's address, wherever it is kept. */
export type AddressParts = z.output<typeof CheckoutAddress>;

/** What every page is drawn with. */
export interface PageLook {
  readonly storeName: string;
  /** The store's country: a new address starts in it. */
  readonly countryCode: string;
  /** The store's language. */
  readonly locale: string;
  readonly t: Translator;
  /** In the store's language and time zone. */
  readonly formatters: Formatters;
  /** The policies the store has written, which every page links to (CNT-005). */
  readonly policies: readonly PolicyType[];
  /** The theme's settings as custom properties (`css-variables.ts`), already safe in CSS. */
  readonly variables: Readonly<Record<string, string>>;
  /** The `@font-face` rules of the fonts those name. */
  readonly fontFaces: string;
}

/** Messages by the name of the field they are about. */
export type FieldErrors = Readonly<Record<string, string>>;
/** What a form shows: a shopper's own words again, after a refusal. */
export type FormValues = Readonly<Record<string, string>>;

/** What the account's and the checkout's pages share. */
const STYLE = `
*,*::before,*::after{box-sizing:border-box}
:root{--bg:var(--sb-color-background,#fff);--fg:var(--sb-color-text,#111827);
--accent:var(--sb-color-accent,#1d4ed8);--on-accent:var(--sb-color-accent-text,#fff);
--radius:var(--sb-radius,6px);--border:color-mix(in srgb,var(--fg) 55%,var(--bg));
--subtle:color-mix(in srgb,var(--fg) 6%,var(--bg));
--font:var(--sb-font-body,system-ui,sans-serif);font-size:var(--sb-font-scale,100%)}
body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--font);line-height:1.5;
overflow-wrap:break-word}
header,main,footer{max-inline-size:44rem;margin-inline:auto;padding-inline:1rem}
header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1rem;
padding-block:1rem;border-block-end:1px solid var(--border)}
main{padding-block:2rem 4rem}
footer{padding-block-end:2rem;font-size:.875rem}
h1,h2{margin-block:0 1rem;font-family:var(--sb-font-heading,var(--font));
font-weight:var(--sb-heading-weight,700);line-height:1.2}
h1{font-size:1.75rem}h2{font-size:1.25rem}
p{margin-block:0 1rem}
a{color:inherit;text-underline-offset:.2em}
:focus-visible{outline:2px solid var(--fg);outline-offset:2px}
.skip{position:absolute;inset-inline-start:1rem;inset-block-start:-10rem;padding:.75rem;
background:var(--bg)}
.skip:focus{inset-block-start:0}
.brand{font-size:1.25rem;font-weight:var(--sb-heading-weight,700);text-decoration:none}
.link{display:inline-flex;align-items:center;min-block-size:2.75rem}
nav ul,.cards{margin:0;padding:0;list-style:none}
nav ul{display:flex;flex-wrap:wrap;gap:.25rem 1.5rem;margin-block-end:1.5rem;
border-block-end:1px solid var(--border)}
footer nav ul{margin:0;padding-block-start:1rem;border-block:1px solid var(--border);
border-block-end:0}
nav a{text-decoration:none}
footer nav a{text-decoration:underline}
.unseen{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);
white-space:nowrap}
nav a[aria-current]{font-weight:700;box-shadow:inset 0 -3px var(--accent)}
.fields{display:grid;gap:1rem}
@media (min-width:36em){.fields{grid-template-columns:1fr 1fr}.wide{grid-column:1/-1}}
label{display:block;margin-block-end:.25rem;font-weight:600}
input:not([type=checkbox]),select{inline-size:100%;min-block-size:2.75rem;padding:.5rem .75rem;
border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);color:var(--fg);
font:inherit}
input[aria-invalid=true]:not([type=checkbox]),select[aria-invalid=true]{border-width:2px}
.check{display:flex;align-items:center;gap:.75rem;min-block-size:2.75rem;margin:0;font-weight:400}
.check input{inline-size:1.25rem;block-size:1.25rem;accent-color:var(--accent)}
.hint,.error{margin-block:.25rem 0}
.hint{font-size:.875rem}
.error{font-weight:600}
.error::before{content:"⚠ "}
.code{max-inline-size:12rem}
.actions{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem 1rem;margin-block-start:1.5rem}
button,.button{display:inline-flex;align-items:center;justify-content:center;min-block-size:2.75rem;
padding:.5rem 1.25rem;border:1px solid var(--accent);border-radius:var(--radius);
background:var(--accent);color:var(--on-accent);font:inherit;font-weight:600;text-decoration:none;
cursor:pointer}
button.plain,summary{padding-inline:0;border-color:transparent;background:none;color:inherit;
font-weight:400;text-decoration:underline;text-underline-offset:.2em}
summary{display:inline-flex;align-items:center;min-block-size:2.75rem;cursor:pointer}
.notice{padding:.75rem 1rem;border:1px solid var(--border);border-inline-start-width:4px;
border-radius:var(--radius);background:var(--subtle)}
.cards{display:grid;gap:1rem;margin-block-end:1.5rem}
.card{padding:1rem;border:1px solid var(--border);border-radius:var(--radius)}
address{font-style:normal}
.tag{font-size:.875rem;font-weight:600}
`;

/** The page's one stylesheet: the theme's settings, its fonts, then the pages' own rules. */
function styleOf({ variables, fontFaces }: PageLook, own: string): string {
  const declared = Object.entries(variables).map(([name, value]) => `${name}:${value}`);
  return `${fontFaces}\n:root{${declared.join(';')}}${STYLE}${own}`;
}

const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

/**
 * Only the page's own style and script, by their hashes, and pictures of the origins it shows:
 * no other origin, no inline attribute, and nobody else's script (security §6.2).
 */
function policyOf(style: string, { script = '', images = [], frame }: ShopperPage): string {
  const origins = new Set(
    images.map((url) => (URL.canParse(url) ? new URL(url).origin : "'self'")),
  );
  return [
    "default-src 'none'",
    `style-src ${sha256(style)}`,
    ...(script === '' ? [] : [`script-src ${sha256(script)}`]),
    ...(origins.size === 0 ? [] : [`img-src ${[...origins].join(' ')}`]),
    ...(frame === undefined ? [] : ["frame-src 'self'"]),
    "font-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export interface ShopperPage {
  readonly title: string;
  readonly content: Html;
  /** Rules of these pages beside the shared ones. */
  readonly style?: string;
  /** Makes the page nicer to use; every form works without it. */
  readonly script?: string;
  /** The addresses of the pictures it shows. */
  readonly images?: readonly string[];
  /** The store's logo, instead of its name. */
  readonly logo?: PageLogo | null;
  /** Another address to go on to, and the seconds to wait before. */
  readonly refresh?: { readonly url: string; readonly seconds: number };
  /** A page of the store's own that does its work out of sight. */
  readonly frame?: string;
  /** Whether the address is a secret, which no other page may be told. */
  readonly secret?: boolean;
  /** Whether the next site is told which store the shopper comes from: its origin, and no more. */
  readonly namesOrigin?: boolean;
}

export interface PageLogo {
  readonly url: string;
  readonly width: number;
  readonly height: number;
}

/** A policy, read beside the page: what is typed into its forms stays. */
export const policyLink = (t: Translator, type: PolicyType): Html =>
  markup`<a class="link" href="${policyPath(type)}" target="_blank" rel="noopener">${t(
    POLICY_TITLES[type],
  )}<span class="unseen"> ${t('storefront.policies.newTab')}</span></a>`;

function policiesFooter({ t, policies }: PageLook): Html | null {
  return policies.length === 0
    ? null
    : markup`<footer><nav aria-label="${t('storefront.policies.title')}"><ul>${policies.map(
        (type) => markup`<li>${policyLink(t, type)}</li>`,
      )}</ul></nav></footer>`;
}

/** `page` as a response of one shopper: kept by no cache, and by no search engine. */
export function pageResponse(look: PageLook, page: ShopperPage, status = 200): Response {
  const { t, storeName } = look;
  const { script = '', logo = null, refresh } = page;
  const lang = supportedLocale(look.locale);
  const style = styleOf(look, page.style ?? '');
  const document = markup`<!doctype html>
<html lang="${lang}" dir="${textDirection(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${
  refresh === undefined
    ? null
    : markup`<meta http-equiv="refresh" content="${`${String(refresh.seconds)};url=${refresh.url}`}">`
}
<title>${t('storefront.account.pageTitle', { page: page.title, store: storeName })}</title>
<style>${new Html(style)}</style>
</head>
<body>
<a class="skip" href="#main">${t('storefront.account.skip')}</a>
<header>
<a class="brand link" href="/">${
    logo === null
      ? storeName
      : markup`<img src="${logo.url}" alt="${storeName}" width="${logo.width}" height="${logo.height}">`
  }</a>
<a class="link" href="/">${t('storefront.account.backToStore', { store: storeName })}</a>
</header>
<main id="main" tabindex="-1">
${page.content}
</main>
${policiesFooter(look)}
${
  page.frame === undefined
    ? null
    : markup`<iframe src="${page.frame}" title="" hidden aria-hidden="true" referrerpolicy="no-referrer"></iframe>`
}
${script === '' ? null : markup`<script>${new Html(script)}</script>`}
</body>
</html>
`;
  const images = [...(page.images ?? []), ...(logo === null ? [] : [logo.url])];
  return new Response(document.text, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store',
      'content-security-policy': policyOf(style, { ...page, images }),
      // The browser still names this origin to the store's own forms.
      'referrer-policy':
        page.secret === true
          ? 'no-referrer'
          : page.namesOrigin === true
            ? 'strict-origin-when-cross-origin'
            : 'same-origin',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'x-robots-tag': 'noindex',
    },
  });
}

export const problemNotice = (message: string | null): Html | null =>
  message === null ? null : markup`<p class="notice" role="alert">${message}</p>`;

export const doneNotice = (message: string | null): Html | null =>
  message === null ? null : markup`<p class="notice" role="status">${message}</p>`;

export interface FieldSpec {
  readonly name: string;
  /** Where a page has the field more than once; its name otherwise. */
  readonly id?: string;
  readonly label: string;
  readonly value: string;
  readonly error: string | undefined;
  readonly autocomplete: string;
  readonly maxLength: number;
  readonly required?: boolean;
  readonly type?: 'text' | 'email' | 'tel';
  readonly wide?: boolean;
  /** The choices of a list, instead of text. */
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly placeholder?: string;
  /** What the page's script says when the field is not empty and not right. */
  readonly invalid?: string;
  /** The button that shows the form again for another choice; the script presses it. */
  readonly submits?: string;
  /** Whether it has the focus, after that. */
  readonly focused?: boolean;
}

export function field(spec: FieldSpec): Html {
  const { name, id = name, value, error, options, required = false } = spec;
  // Boolean attributes and the error's reference are ours alone, never a shopper's words.
  const shared = markup`id="${id}" name="${name}" autocomplete="${spec.autocomplete}"${
    required ? markup` required` : null
  }${error === undefined ? null : markup` aria-invalid="true" aria-describedby="${id}-error"`}${
    spec.invalid === undefined ? null : markup` data-invalid="${spec.invalid}"`
  }${spec.submits === undefined ? null : markup` data-submits="${spec.submits}"`}${
    spec.focused === true ? markup` autofocus` : null
  }`;
  const control =
    options === undefined
      ? markup`<input ${shared} type="${spec.type ?? 'text'}" value="${value}" maxlength="${spec.maxLength}">`
      : markup`<select ${shared}>${
          spec.placeholder === undefined
            ? null
            : markup`<option value="">${spec.placeholder}</option>`
        }${options.map(
          (option) =>
            markup`<option value="${option.value}"${option.value === value ? markup` selected` : null}>${option.label}</option>`,
        )}</select>`;
  return markup`<div${spec.wide === true ? markup` class="wide"` : null}>
<label for="${id}">${spec.label}</label>
${control}
${error === undefined ? null : markup`<p class="error" id="${id}-error">${error}</p>`}
</div>`;
}

/** An address as its country writes it, for a reader of the store's language (I18N-002). */
export function envelopeOf(
  address: AddressParts & { readonly phone?: string },
  countries: ReadonlyMap<string, string>,
  locale: string,
): readonly string[] {
  const { firstName, lastName, countryCode, phone = '' } = address;
  return [
    ...addressLines({ ...address, name: `${firstName} ${lastName}` }, locale),
    countries.get(countryCode) ?? countryCode,
    phone,
  ].filter((line) => line !== '');
}

/** Every country, by its name in the store's language. */
export const countriesIn = (locale: string): ReturnType<typeof countryOptions> =>
  countryOptions(supportedLocale(locale));

/** The fields of an address form: autocomplete token, longest value. */
export const ADDRESS_FIELDS = {
  firstName: ['given-name', CUSTOMER_NAME_MAX_LENGTH],
  lastName: ['family-name', CUSTOMER_NAME_MAX_LENGTH],
  company: ['organization', 200],
  address1: ['address-line1', 200],
  address2: ['address-line2', 200],
  postalCode: ['postal-code', 20],
  city: ['address-level2', 100],
  regionCode: ['address-level1', 100],
  countryCode: ['country', 2],
  phone: ['tel', CUSTOMER_PHONE_MAX_LENGTH],
} as const;

export type AddressFormField = keyof typeof ADDRESS_FIELDS;

export const WIDE_FIELDS: ReadonlySet<string> = new Set(['company', 'address1', 'address2']);

/** The names of the fields an address form posts. */
// Verified boundary: the keys of the object above.
export const ADDRESS_FIELD_NAMES = Object.keys(ADDRESS_FIELDS) as readonly AddressFormField[];

/** What the country calls a field of its addresses, in the store's language. */
export function addressLabel(t: Translator, name: AddressFormField, format: AddressFormat): string {
  const { cityLabel, postalLabel, regionLabel } = format;
  if (name === 'city') {
    return t(`address.city.${cityLabel === 'post_town' ? 'postTown' : cityLabel}`);
  }
  if (name === 'postalCode') return t(`address.postal.${postalLabel}`);
  if (name === 'regionCode') {
    return t(`address.region.${regionLabel === 'do_si' ? 'doSi' : regionLabel}`);
  }
  return t(`storefront.account.${name}`);
}

/** Why the field `name` of an address or a contact was refused, in the store's language. */
export function fieldProblem(
  t: Translator,
  name: string,
  { value, countryCode }: { readonly value: string; readonly countryCode: string },
): string {
  if (value.trim() === '') return t('storefront.account.required');
  if (name === 'regionCode') return t('address.unknownRegion');
  if (name === 'postalCode') {
    const example = addressFormat(countryCode).postalExample;
    return example === null
      ? t('address.invalidPostalCode')
      : t('address.invalidPostalCodeLike', { example });
  }
  if (name === 'email') return t('storefront.account.invalidEmail');
  return t(
    name === 'phone' ? 'storefront.account.invalidPhone' : 'storefront.account.invalidField',
  );
}
