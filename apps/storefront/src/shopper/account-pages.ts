// The pages of a shopper's account (storefront §10; P4.3.3, P4.3.4), first-party (`page-parts.ts`).
// They have no script at all.
import {
  CUSTOMER_NAME_MAX_LENGTH,
  CUSTOMER_PHONE_MAX_LENGTH,
  type CustomerAddress,
  type CustomerProfile,
  type listOwnOrders,
  type RouteReplyBody,
} from '@sb/contracts';
import { addressFormat, isAddressCountry, regionOptions } from '@sb/core/addresses';
import type { z } from 'zod';

import { moneyOf } from '../render/suggest.ts';
import { type Html, markup } from './html.ts';
import { deliveryText, paymentText } from './order-text.ts';
import {
  ADDRESS_FIELD_NAMES,
  ADDRESS_FIELDS,
  type AddressFormField,
  addressLabel,
  countriesIn,
  doneNotice,
  envelopeOf,
  field,
  type FieldErrors,
  type FormValues,
  type PageLook,
  problemNotice,
  type ShopperPage,
  WIDE_FIELDS,
} from './page-parts.ts';

export type AddressBody = z.output<typeof CustomerAddress>;
export type ProfileBody = z.output<typeof CustomerProfile>;
type OwnOrders = RouteReplyBody<typeof listOwnOrders, 200>;

export const ACCOUNT = '/account';
export const SIGN_IN = `${ACCOUNT}/sign-in`;
const VERIFY = `${ACCOUNT}/verify`;
const SIGN_OUT = `${ACCOUNT}/sign-out`;
export const PROFILE = `${ACCOUNT}/profile`;
export const ADDRESSES = `${ACCOUNT}/addresses`;
const NEW_ADDRESS = `${ADDRESSES}/new`;

/** The first step: the email to send a code to. */
export function signInPage(
  { t }: PageLook,
  { email, error, message }: { email: string; error?: string; message?: string },
): ShopperPage {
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
  { t }: PageLook,
  { email, error, message }: { email: string; error?: string; message?: string },
): ShopperPage {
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
function signedIn({ t }: PageLook, tab: Tab, title: string, content: Html): ShopperPage {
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

/** The shopper's orders, the newest first; each leads to its own page (SFR-009). */
export function ordersPage(
  look: PageLook,
  { email, orders }: { readonly email: string; readonly orders: OwnOrders },
): ShopperPage {
  const { t, formatters } = look;
  const { nextCursor } = orders.page;
  const cards = orders.data.map((order) => {
    const states =
      order.status === 'cancelled'
        ? [t('storefront.account.orderCancelled')]
        : [paymentText(t, order), deliveryText(t, order, order.deliveryMethod ?? null)];
    return markup`<li class="card">
<p><a class="link" href="/orders/${order.statusToken}">${t('storefront.order.title', { name: order.name })}</a></p>
<p>${formatters.date(new Date(order.placedAt), 'long')} · ${formatters.money(moneyOf(order.total))}<br>
${states.filter((state) => state !== null).join(' · ')}</p>
</li>`;
  });
  return signedIn(
    look,
    'orders',
    t('storefront.account.orders'),
    markup`<p>${t('storefront.account.signedInAs', { email })}</p>
${
  cards.length === 0
    ? markup`<p>${t('storefront.account.noOrders')}</p>
<p><a class="button" href="/">${t('storefront.account.shop')}</a></p>`
    : markup`<ul class="cards">${cards}</ul>`
}
${
  nextCursor === null
    ? null
    : markup`<p><a class="link" href="${ACCOUNT}?${new URLSearchParams({ after: nextCursor }).toString()}">${t('storefront.account.olderOrders')}</a></p>`
}`,
  );
}

export function profilePage(
  look: PageLook,
  profile: ProfileBody,
  {
    values,
    errors = {},
    done = null,
  }: { values?: FormValues; errors?: FieldErrors; done?: string | null } = {},
): ShopperPage {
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

export function addressesPage(
  look: PageLook,
  addresses: readonly AddressBody[],
  done: string | null = null,
): ShopperPage {
  const { t } = look;
  const countries = new Map(countriesIn(look.locale).map(({ value, label }) => [value, label]));
  const cards = addresses.map(
    (address) => markup`<li class="card">
${address.isDefault ? markup`<p class="tag">${t('storefront.account.defaultAddress')}</p>` : null}
<address>${envelopeOf(address, countries, look.locale).map((line) => markup`<bdi>${line}</bdi><br>`)}</address>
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
  look: PageLook,
  address: AddressBody | null,
  {
    values,
    errors = {},
    message = null,
  }: { values: FormValues; errors?: FieldErrors; message?: string | null },
): ShopperPage {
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
      wide: WIDE_FIELDS.has(name),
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
export function messagePage({ t }: PageLook, kind: 'notFound' | 'failed'): ShopperPage {
  const title = t(`storefront.account.${kind}Title`);
  return {
    title,
    content: markup`<h1>${title}</h1>
<p>${t(`storefront.account.${kind}`)}</p>
<p><a class="link" href="${ACCOUNT}">${t('storefront.account.title')}</a></p>`,
  };
}
