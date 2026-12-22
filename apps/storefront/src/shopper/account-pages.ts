// The pages of a shopper's account (storefront §10; P4.3.3, P4.3.4), first-party: they take the
// published theme's colors, fonts and shape, and never its sections, its code or anyone's script.
// They have no script at all, so every form works in every browser, and their content-security
// policy allows only their one stylesheet and the store's own fonts and form targets.
import { createHash } from 'node:crypto';

import {
  CUSTOMER_NAME_MAX_LENGTH,
  CUSTOMER_PHONE_MAX_LENGTH,
  type CustomerAddress,
  type CustomerProfile,
} from '@sb/contracts';
import {
  addressFormat,
  type AddressFormat,
  addressLines,
  isAddressCountry,
  regionOptions,
} from '@sb/core/addresses';
import { countryOptions, textDirection } from '@sb/i18n';
import type { z } from 'zod';

import { catalogLocale, type Translator } from '../i18n.ts';
import { Html, markup } from './html.ts';

export type AddressBody = z.output<typeof CustomerAddress>;
export type ProfileBody = z.output<typeof CustomerProfile>;

/** What every page is drawn with. */
export interface AccountLook {
  readonly storeName: string;
  /** The store's country: a new address starts in it. */
  readonly countryCode: string;
  /** The store's language. */
  readonly locale: string;
  readonly t: Translator;
  /** The theme's settings as custom properties (`css-variables.ts`), already safe in CSS. */
  readonly variables: Readonly<Record<string, string>>;
  /** The `@font-face` rules of the fonts those name. */
  readonly fontFaces: string;
}

/** Messages by the name of the field they are about. */
export type FieldErrors = Readonly<Record<string, string>>;
/** What a form shows: a shopper's own words again, after a refusal. */
export type FormValues = Readonly<Record<string, string>>;

export const ACCOUNT = '/account';
export const SIGN_IN = `${ACCOUNT}/sign-in`;
const VERIFY = `${ACCOUNT}/verify`;
const SIGN_OUT = `${ACCOUNT}/sign-out`;
export const PROFILE = `${ACCOUNT}/profile`;
export const ADDRESSES = `${ACCOUNT}/addresses`;
const NEW_ADDRESS = `${ADDRESSES}/new`;

const STYLE = `
*,*::before,*::after{box-sizing:border-box}
:root{--bg:var(--sb-color-background,#fff);--fg:var(--sb-color-text,#111827);
--accent:var(--sb-color-accent,#1d4ed8);--on-accent:var(--sb-color-accent-text,#fff);
--radius:var(--sb-radius,6px);--border:color-mix(in srgb,var(--fg) 55%,var(--bg));
--subtle:color-mix(in srgb,var(--fg) 6%,var(--bg));
--font:var(--sb-font-body,system-ui,sans-serif);font-size:var(--sb-font-scale,100%)}
body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--font);line-height:1.5;
overflow-wrap:break-word}
header,main{max-inline-size:44rem;margin-inline:auto;padding-inline:1rem}
header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1rem;
padding-block:1rem;border-block-end:1px solid var(--border)}
main{padding-block:2rem 4rem}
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
nav a{text-decoration:none}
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
function styleOf({ variables, fontFaces }: AccountLook): string {
  const declared = Object.entries(variables).map(([name, value]) => `${name}:${value}`);
  return `${fontFaces}\n:root{${declared.join(';')}}${STYLE}`;
}

/** Only `style`, by its hash: neither scripts nor other origins nor inline attributes. */
function policyOf(style: string): string {
  const hash = createHash('sha256').update(style).digest('base64');
  return [
    "default-src 'none'",
    `style-src 'sha256-${hash}'`,
    "font-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export interface AccountPage {
  readonly title: string;
  readonly content: Html;
}

/** `page` as a response of one shopper: kept by no cache, and by no search engine. */
export function pageResponse(look: AccountLook, page: AccountPage, status = 200): Response {
  const { t, storeName } = look;
  const lang = catalogLocale(look.locale);
  const style = styleOf(look);
  const document = markup`<!doctype html>
<html lang="${lang}" dir="${textDirection(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${t('storefront.account.pageTitle', { page: page.title, store: storeName })}</title>
<style>${new Html(style)}</style>
</head>
<body>
<a class="skip" href="#main">${t('storefront.account.skip')}</a>
<header>
<a class="brand link" href="/">${storeName}</a>
<a class="link" href="/">${t('storefront.account.backToStore', { store: storeName })}</a>
</header>
<main id="main" tabindex="-1">
${page.content}
</main>
</body>
</html>
`;
  return new Response(document.text, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store',
      'content-security-policy': policyOf(style),
      // The browser still names this origin to the store's own forms.
      'referrer-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'x-robots-tag': 'noindex',
    },
  });
}

const problemNotice = (message: string | null): Html | null =>
  message === null ? null : markup`<p class="notice" role="alert">${message}</p>`;

const doneNotice = (message: string | null): Html | null =>
  message === null ? null : markup`<p class="notice" role="status">${message}</p>`;

interface FieldSpec {
  readonly name: string;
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
}

function field(spec: FieldSpec): Html {
  const { name, value, error, options, required = false } = spec;
  // Boolean attributes and the error's reference are ours alone, never a shopper's words.
  const shared = markup`id="${name}" name="${name}" autocomplete="${spec.autocomplete}"${
    required ? markup` required` : null
  }${error === undefined ? null : markup` aria-invalid="true" aria-describedby="${name}-error"`}`;
  const control =
    options === undefined
      ? markup`<input ${shared} type="${spec.type ?? 'text'}" value="${value}" maxlength="${spec.maxLength}">`
      : markup`<select ${shared}><option value="">${spec.placeholder ?? ''}</option>${options.map(
          (option) =>
            markup`<option value="${option.value}"${option.value === value ? markup` selected` : null}>${option.label}</option>`,
        )}</select>`;
  return markup`<div${spec.wide === true ? markup` class="wide"` : null}>
<label for="${name}">${spec.label}</label>
${control}
${error === undefined ? null : markup`<p class="error" id="${name}-error">${error}</p>`}
</div>`;
}

/** The first step: the email to send a code to. */
export function signInPage(
  { t }: AccountLook,
  { email, error, message }: { email: string; error?: string; message?: string },
): AccountPage {
  const title = t('storefront.account.signIn');
  return {
    title,
    content: markup`<h1>${title}</h1>
${problemNotice(message ?? null)}
<p>${t('storefront.account.signInHelp')}</p>
<form method="post" action="${SIGN_IN}" novalidate>
${field({
  name: 'email',
  label: t('storefront.account.email'),
  value: email,
  error,
  autocomplete: 'email',
  type: 'email',
  maxLength: 254,
  required: true,
})}
<div class="actions"><button>${t('storefront.account.sendCode')}</button></div>
</form>`,
  };
}

/** The second step: the code that was sent. */
export function codePage(
  { t }: AccountLook,
  { email, error, message }: { email: string; error?: string; message?: string },
): AccountPage {
  const title = t('storefront.account.enterCode');
  return {
    title,
    content: markup`<h1>${title}</h1>
${problemNotice(message ?? null)}
<p>${t('storefront.account.codeSent', { email })}</p>
<form method="post" action="${VERIFY}" novalidate>
<input type="hidden" name="email" value="${email}">
<label for="code">${t('storefront.account.code')}</label>
<input class="code" id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required${
      error === undefined ? null : markup` aria-invalid="true" aria-describedby="code-error"`
    }>
${error === undefined ? null : markup`<p class="error" id="code-error">${error}</p>`}
<div class="actions"><button>${t('storefront.account.signIn')}</button></div>
</form>
<form method="post" action="${SIGN_IN}">
<input type="hidden" name="email" value="${email}">
<div class="actions">
<button class="plain">${t('storefront.account.resend')}</button>
<a class="link" href="${SIGN_IN}">${t('storefront.account.otherEmail')}</a>
</div>
</form>`,
  };
}

type Tab = 'orders' | 'addresses' | 'profile';

/** The pages of a signed-in shopper share their navigation and the way out. */
function signedIn({ t }: AccountLook, tab: Tab, title: string, content: Html): AccountPage {
  const link = (name: Tab, href: string) =>
    markup`<li><a class="link" href="${href}"${
      name === tab ? markup` aria-current="page"` : null
    }>${t(`storefront.account.${name}`)}</a></li>`;
  return {
    title,
    content: markup`<nav aria-label="${t('storefront.account.navigation')}"><ul>
${[link('orders', ACCOUNT), link('addresses', ADDRESSES), link('profile', PROFILE)]}
</ul></nav>
<h1>${title}</h1>
${content}
<form method="post" action="${SIGN_OUT}"><div class="actions"><button class="plain">${t(
      'storefront.account.signOut',
    )}</button></div></form>`,
  };
}

/** Orders come with P4-WP8; until then nobody has one. */
export function ordersPage(look: AccountLook, { email }: { readonly email: string }): AccountPage {
  const { t } = look;
  return signedIn(
    look,
    'orders',
    t('storefront.account.orders'),
    markup`<p>${t('storefront.account.signedInAs', { email })}</p>
<p>${t('storefront.account.noOrders')}</p>
<p><a class="button" href="/">${t('storefront.account.shop')}</a></p>`,
  );
}

export function profilePage(
  look: AccountLook,
  profile: ProfileBody,
  {
    values,
    errors = {},
    done = null,
  }: { values?: FormValues; errors?: FieldErrors; done?: string | null } = {},
): AccountPage {
  const { t } = look;
  const shown = values ?? {
    firstName: profile.firstName,
    lastName: profile.lastName,
    phone: profile.phone,
    ...(profile.marketing.accepted ? { acceptsMarketing: 'on' } : {}),
  };
  const text = (
    name: 'firstName' | 'lastName' | 'phone',
    autocomplete: string,
    maxLength: number,
  ) =>
    field({
      name,
      label: t(`storefront.account.${name}`),
      value: shown[name] ?? '',
      error: errors[name],
      autocomplete,
      maxLength,
      ...(name === 'phone' ? { type: 'tel' as const } : {}),
    });
  return signedIn(
    look,
    'profile',
    t('storefront.account.profile'),
    markup`${doneNotice(done)}${problemNotice(
      Object.keys(errors).length === 0 ? null : t('storefront.account.problem'),
    )}
<p><strong>${profile.email}</strong><br>${t('storefront.account.emailFixed')}</p>
<form method="post" action="${PROFILE}" novalidate>
<div class="fields">
${[
  text('firstName', 'given-name', CUSTOMER_NAME_MAX_LENGTH),
  text('lastName', 'family-name', CUSTOMER_NAME_MAX_LENGTH),
  text('phone', 'tel', CUSTOMER_PHONE_MAX_LENGTH),
]}
<label class="check wide"><input type="checkbox" name="acceptsMarketing"${
      shown.acceptsMarketing === undefined ? null : markup` checked`
    }>${t('storefront.account.marketing')}</label>
</div>
<div class="actions"><button>${t('storefront.account.save')}</button></div>
</form>`,
  );
}

/** An address as its country writes it, for a reader of the store's language (I18N-002). */
function envelopeOf(
  address: AddressBody,
  countries: ReadonlyMap<string, string>,
  locale: string,
): readonly string[] {
  const { firstName, lastName, countryCode, phone } = address;
  return [
    ...addressLines({ ...address, name: `${firstName} ${lastName}` }, locale),
    countries.get(countryCode) ?? countryCode,
    phone,
  ].filter((line) => line !== '');
}

const countriesIn = (locale: string) => countryOptions(catalogLocale(locale));

export function addressesPage(
  look: AccountLook,
  addresses: readonly AddressBody[],
  done: string | null = null,
): AccountPage {
  const { t } = look;
  const countries = new Map(countriesIn(look.locale).map(({ value, label }) => [value, label]));
  const cards = addresses.map(
    (address) => markup`<li class="card">
${address.isDefault ? markup`<p class="tag">${t('storefront.account.defaultAddress')}</p>` : null}
<address>${envelopeOf(address, countries, look.locale).map((line) => markup`${line}<br>`)}</address>
<a class="link" href="${ADDRESSES}/${address.id}" aria-label="${t('storefront.account.editNamed', {
      address: address.address1,
    })}">${t('storefront.account.edit')}</a>
</li>`,
  );
  return signedIn(
    look,
    'addresses',
    t('storefront.account.addresses'),
    markup`${doneNotice(done)}
${
  cards.length === 0
    ? markup`<p>${t('storefront.account.noAddresses')}</p>`
    : markup`<ul class="cards">${cards}</ul>`
}
<p><a class="button" href="${NEW_ADDRESS}">${t('storefront.account.addAddress')}</a></p>`,
  );
}

/** The fields of an address form: autocomplete token, longest value. */
const ADDRESS_FIELDS = {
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

type AddressFormField = keyof typeof ADDRESS_FIELDS;

const WIDE: ReadonlySet<string> = new Set(['company', 'address1', 'address2']);

/** The names of the fields an address form posts. */
// Verified boundary: the keys of the object above.
export const ADDRESS_FIELD_NAMES = Object.keys(ADDRESS_FIELDS) as readonly AddressFormField[];

/** What the country calls a field of its addresses, in the store's language. */
function addressLabel(t: Translator, name: AddressFormField, format: AddressFormat): string {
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

/** What the form of an address starts with. */
export function addressValues(address: AddressBody): FormValues {
  return Object.fromEntries(ADDRESS_FIELD_NAMES.map((name) => [name, address[name]]));
}

/**
 * The form of a new address, or of `address`, which can also be deleted. It has the fields of the
 * chosen country in its order (CHK-003); without a script, another country is a page of its own,
 * asked for with `?country=`.
 */
export function addressPage(
  look: AccountLook,
  address: AddressBody | null,
  {
    values,
    errors = {},
    message = null,
  }: { values: FormValues; errors?: FieldErrors; message?: string | null },
): AccountPage {
  const { t } = look;
  const action = address === null ? NEW_ADDRESS : `${ADDRESSES}/${address.id}`;
  const problem =
    message ?? (Object.keys(errors).length === 0 ? null : t('storefront.account.problem'));
  const countries = countriesIn(look.locale);
  const chosen = values.countryCode ?? '';
  const countryCode = isAddressCountry(chosen) ? chosen : look.countryCode;
  const format = addressFormat(countryCode);
  const regions = regionOptions(countryCode, look.locale);
  const required = new Set<string>(
    format.fields.flatMap((entry) => (entry.required ? [entry.name] : [])),
  );
  const names: readonly AddressFormField[] = [
    'firstName',
    'lastName',
    'company',
    ...format.fields.map(({ name }) => name),
    'phone',
  ];
  const fields = names.map((name) => {
    const [autocomplete, maxLength] = ADDRESS_FIELDS[name];
    const label = addressLabel(t, name, format);
    return field({
      name,
      label: required.has(name) ? label : t('storefront.account.optional', { label }),
      value: values[name] ?? '',
      error: errors[name],
      autocomplete,
      maxLength,
      required: required.has(name),
      wide: WIDE.has(name),
      ...(name === 'phone' ? { type: 'tel' as const } : {}),
      ...(name === 'regionCode'
        ? { options: regions, placeholder: t('storefront.account.chooseRegion') }
        : {}),
    });
  });
  const isDefault =
    address?.isDefault === true
      ? markup`<p class="wide tag">${t('storefront.account.defaultAddress')}</p>`
      : markup`<label class="check wide"><input type="checkbox" name="isDefault"${
          values.isDefault === undefined ? null : markup` checked`
        }>${t('storefront.account.makeDefault')}</label>`;
  return signedIn(
    look,
    'addresses',
    t(address === null ? 'storefront.account.addAddress' : 'storefront.account.editAddress'),
    markup`${problemNotice(problem)}
<form method="get" action="${action}">
<div class="fields">
<div><label for="country">${t('storefront.account.countryCode')}</label>
<select id="country" name="country" autocomplete="country">${countries.map(
      ({ value, label }) =>
        markup`<option value="${value}"${value === countryCode ? markup` selected` : null}>${label}</option>`,
    )}</select></div>
</div>
<div class="actions"><button class="plain">${t('storefront.account.changeCountry')}</button></div>
</form>
<form method="post" action="${action}" novalidate>
<input type="hidden" name="countryCode" value="${countryCode}">
<div class="fields">
${fields}
${isDefault}
</div>
<div class="actions"><button>${t('storefront.account.save')}</button>
<a class="link" href="${ADDRESSES}">${t('storefront.account.cancel')}</a></div>
</form>
${
  address === null
    ? null
    : markup`<details><summary>${t('storefront.account.delete')}</summary>
<form method="post" action="${action}">
<input type="hidden" name="intent" value="delete">
<p>${t('storefront.account.deleteConfirm')}</p>
<button>${t('storefront.account.deleteAddress')}</button>
</form></details>`
}`,
  );
}

/** A page that only says something: what is not there, or that the platform failed. */
export function messagePage({ t }: AccountLook, kind: 'notFound' | 'failed'): AccountPage {
  const title = t(`storefront.account.${kind}Title`);
  return {
    title,
    content: markup`<h1>${title}</h1>
<p>${t(`storefront.account.${kind}`)}</p>
<p><a class="link" href="${ACCOUNT}">${t('storefront.account.title')}</a></p>`,
  };
}
