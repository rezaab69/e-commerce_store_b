// The pages of the checkout and of an order (storefront §10; UX §6.3; P4.7.5, P4.7.6), first-party
// (`page-parts.ts`): one flow of steps, of which the done ones fold to a summary with a way back,
// beside what is being bought. Mobile first: there the summary folds to a bar that keeps the total
// in sight. The one script opens it on wide screens, checks a field when it is left, shows the
// form of another country at once and keeps an order from being sent twice.
import {
  type Cart,
  type CheckoutPaymentMethod,
  CART_NOTE_MAX_LENGTH,
  CUSTOMER_PHONE_MAX_LENGTH,
  DISCOUNT_CODE_MAX_LENGTH,
  type ShippingOffer,
  type StorefrontCheckoutSettings,
  type StorefrontOrder,
} from '@sb/contracts';
import { addressFormat, isAddressCountry, regionOptions } from '@sb/core/addresses';
import type { ShownAutomaticDiscount, ShownCartDiscountCode } from '@sb/theme-sdk/runtime';
import type { z } from 'zod';

import { moneyOf, thumbnailOf } from '../render/suggest.ts';
import { type Html, markup } from './html.ts';
import { deliveryText, paymentText } from './order-text.ts';
import {
  ADDRESS_FIELDS,
  type AddressFormField,
  addressLabel,
  countriesIn,
  envelopeOf,
  field,
  type FieldErrors,
  type FormValues,
  type PageLogo,
  type PageLook,
  policyLink,
  problemNotice,
  type ShopperPage,
  WIDE_FIELDS,
} from './page-parts.ts';

export type CartBody = z.output<typeof Cart>;
type OfferBody = z.output<typeof ShippingOffer>;
type MethodBody = z.output<typeof CheckoutPaymentMethod>;
export type OrderBody = z.output<typeof StorefrontOrder>;
type Shipment = OrderBody['fulfillments'][number];
export type CheckoutRules = z.output<typeof StorefrontCheckoutSettings>;

export interface CheckoutLook extends PageLook {
  readonly logo: PageLogo | null;
  readonly rules: CheckoutRules;
}

export const CHECKOUT = '/checkout';
export const CHECKOUT_RETURN = `${CHECKOUT}/return`;
const CART = '/cart';

export type CheckoutStep = 'information' | 'shipping' | 'payment';
/** The groups of address fields; a field posts as `<group>.<name>`. */
export type AddressGroup = 'shipping' | 'billing';

const STYLE = `
header,main,footer{max-inline-size:72rem}
header img{display:block;max-block-size:3.5rem;inline-size:auto;max-inline-size:100%}
.checkout{display:grid;gap:1.5rem}
.checkout>*{min-inline-size:0}
.summary{border:1px solid var(--border);border-radius:var(--radius);background:var(--subtle)}
.summary summary{display:flex;justify-content:space-between;gap:1rem;padding:.5rem 1rem;
text-decoration:none;font-weight:600}
.summary summary span:first-child{text-decoration:underline;text-underline-offset:.2em}
.summary>div{padding:0 1rem 1rem}
.lines{margin:0 0 1rem;padding:0;list-style:none;display:grid;gap:1rem}
.lines li{display:grid;grid-template-columns:4rem 1fr auto;gap:.75rem;align-items:start}
.lines p{margin:0}
.lines img,.lines .blank{inline-size:4rem;block-size:4rem;object-fit:cover;
border:1px solid var(--border);border-radius:var(--radius);background:var(--bg)}
.small{font-size:.875rem}
.amount{text-align:end;white-space:nowrap}
.totals{display:grid;grid-template-columns:1fr auto;gap:.25rem 1rem;margin:1rem 0 0;
padding-block-start:1rem;border-block-start:1px solid var(--border)}
.totals dd{margin:0;text-align:end}
.totals .grand{font-size:1.25rem;font-weight:700}
.shipments{padding-inline-start:1.25rem}
.code-form{display:flex;flex-wrap:wrap;gap:.5rem;align-items:end}
.code-form>div{flex:1 1 10rem}
.applied{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0 1rem}
.applied p{margin:0}
.steps{margin:0;padding:0;list-style:none;display:grid;gap:1rem}
.step{padding:1rem;border:1px solid var(--border);border-radius:var(--radius)}
.step h2{margin:0}
.step h2+*{margin-block-start:1rem}
.step.done .top{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0 1rem}
.step.done .top>*{margin-block:0}
.step p:last-child{margin-block-end:0}
fieldset{margin:0 0 1.5rem;padding:0;border:0;min-inline-size:0}
legend{padding:0;margin-block-end:.75rem;font-size:1.125rem;font-weight:700}
textarea{inline-size:100%;min-block-size:5rem;padding:.5rem .75rem;border:1px solid var(--border);
border-radius:var(--radius);background:var(--bg);color:var(--fg);font:inherit}
form:has(#billingSame:checked) .billing{display:none}
.choice{display:flex;align-items:center;gap:.75rem;min-block-size:2.75rem;padding:.5rem 1rem;
margin:0;border:1px solid var(--border);border-block-end-width:0;font-weight:400}
.choice:first-of-type{border-start-start-radius:var(--radius);border-start-end-radius:var(--radius)}
.choice:last-of-type{border-block-end-width:1px;border-end-start-radius:var(--radius);
border-end-end-radius:var(--radius)}
.choice input{inline-size:1.25rem;block-size:1.25rem;flex:none;accent-color:var(--accent)}
.choice .name{flex:1;min-inline-size:0}
.choice strong,.choice small{display:block}
.pay{inline-size:100%;font-size:1.125rem}
.facts{display:grid;gap:1.5rem;margin-block-end:1.5rem}
.facts h2{margin-block-end:.25rem;font-size:1.125rem}
.preline{white-space:pre-line}
@media (min-width:36em){.facts{grid-template-columns:1fr 1fr}}
@media (min-width:60em){.checkout{grid-template-columns:minmax(0,1fr) 24rem;align-items:start}
.summary{order:1;position:sticky;inset-block-start:1rem}.pay{inline-size:auto}}
`;

/** Everything here only helps: the server checks again, and answers whole pages without it. */
const SCRIPT = `(()=>{const d=document,s=d.querySelector('details.summary');
if(s){const w=matchMedia('(min-width:60em)'),o=()=>{if(w.matches)s.open=true};o();w.addEventListener('change',o)}
const say=(e,m)=>{const i=e.id+'-error';let p=d.getElementById(i);
if(!m){p?.remove();e.removeAttribute('aria-invalid');e.removeAttribute('aria-describedby');return}
if(!p){p=d.createElement('p');p.className='error';p.id=i;e.after(p)}
p.textContent=m;e.setAttribute('aria-invalid','true');e.setAttribute('aria-describedby',i)};
const check=e=>{if(!e.form?.dataset.required||!e.id||!e.willValidate||!e.getClientRects().length)return true;
const v=e.validity,m=v.valueMissing||e.required&&!e.value.trim()?e.form.dataset.required:v.valid?'':e.dataset.invalid||'';
say(e,m);return !m};
const field=e=>e.matches('input:not([type=checkbox],[type=radio],[type=hidden]),select');
d.addEventListener('focusout',e=>{const t=e.target;if(field(t)&&(t.value||t.getAttribute('aria-invalid')))check(t)});
d.addEventListener('change',e=>{const b=e.target.dataset?.submits;if(b)d.getElementById(b).click()});
for(const e of d.querySelectorAll('[data-submits]'))d.getElementById(e.dataset.submits).parentElement.hidden=true;
let sent=false;
d.addEventListener('submit',e=>{if(sent){e.preventDefault();return}
if(!e.submitter?.formNoValidate){const bad=[...e.target.elements].filter(f=>field(f)&&!check(f));
if(bad.length){e.preventDefault();bad[0].focus();return}}
sent=true;e.submitter?.setAttribute('aria-disabled','true')});
addEventListener('pageshow',()=>{sent=false;d.querySelectorAll('button[aria-disabled]').forEach(b=>b.removeAttribute('aria-disabled'))})})();`;

/** A line of what is bought, in a cart or on an order. */
interface SummaryLine {
  readonly title: string;
  readonly variantTitle: string;
  readonly quantity: number;
  readonly properties: CartBody['lines'][number]['properties'];
  readonly image: CartBody['lines'][number]['image'];
  /** Its price before discounts and tax: the lines add up to the subtotal. */
  readonly subtotal: CartBody['lines'][number]['subtotal'];
  readonly problem: string | null;
}

function linesOf(look: CheckoutLook, lines: readonly SummaryLine[]): Html {
  const { t, formatters } = look;
  return markup`<ul class="lines" aria-label="${t('storefront.checkout.items')}">${lines.map(
    (line) => {
      const image = thumbnailOf(line.image);
      // The title is beside it: the picture adds nothing to read.
      const picture =
        image === null
          ? markup`<span class="blank"></span>`
          : markup`<img src="${image.url}" alt="" width="${image.width}" height="${image.height}">`;
      return markup`<li>${picture}<div><p><strong>${line.title}</strong></p>
${line.variantTitle === '' ? null : markup`<p class="small">${line.variantTitle}</p>`}
${line.properties.map(({ name, value }) => markup`<p class="small">${name}: ${value}</p>`)}
<p class="small">${t('storefront.checkout.quantity', { count: line.quantity })}</p>
${line.problem === null ? null : markup`<p class="error">${line.problem}</p>`}
</div><p class="amount">${formatters.money(moneyOf(line.subtotal))}</p></li>`;
    },
  )}</ul>`;
}

const imagesOf = (lines: readonly SummaryLine[]): string[] =>
  lines.flatMap(({ image }) => {
    const thumbnail = thumbnailOf(image);
    return thumbnail === null ? [] : [thumbnail.url];
  });

function totalsOf(
  rows: readonly (readonly [string, string] | null)[],
  total: string,
  name: string,
) {
  return markup`<dl class="totals">${rows.flatMap((row) =>
    row === null ? [] : [markup`<dt>${row[0]}</dt><dd>${row[1]}</dd>`],
  )}<dt class="grand">${name}</dt><dd class="grand">${total}</dd></dl>`;
}

export interface SummaryState {
  /** What the shown cart says of each line, by its place. */
  readonly problems: readonly (string | null)[];
  readonly codes: readonly ShownCartDiscountCode[];
  readonly automatic: readonly ShownAutomaticDiscount[];
  /** The code that was typed and refused, with the reason. */
  readonly refused: { readonly code: string; readonly reason: string } | null;
}

function cartLines(cart: CartBody, { problems }: SummaryState): SummaryLine[] {
  return cart.lines.map((line, index) => ({
    title: line.productTitle,
    // A product without options has one variant, whose title says nothing.
    variantTitle: line.options.length === 0 ? '' : line.variantTitle,
    quantity: line.quantity,
    properties: line.properties,
    image: line.image,
    subtotal: line.subtotal,
    problem: problems[index] ?? null,
  }));
}

function summaryOf(look: CheckoutLook, cart: CartBody, state: SummaryState): Html {
  const { t, formatters } = look;
  const { totals, shippingRate, requiresShipping } = cart;
  const { codes, automatic, refused } = state;
  const amount = (value: CartBody['totals']['total']) => formatters.money(moneyOf(value));
  const shipping = (): readonly [string, string] | null => {
    if (!requiresShipping) return null;
    const name = t('storefront.checkout.shippingTotal');
    if (shippingRate === null) return [name, t('storefront.checkout.later')];
    const cost = shippingRate.amount;
    return [name, cost.amount === 0 ? t('storefront.checkout.free') : amount(cost)];
  };
  const applied = codes.map(
    ({
      code,
      title,
      effect,
      problem,
    }) => markup`<form class="applied" method="post" action="${CHECKOUT}/discount">
<input type="hidden" name="remove" value="${code}">
<p><strong>${code}</strong>${title === null ? null : markup` ${title}`}<br><span class="small">${effect ?? problem ?? ''}</span></p>
<button class="plain">${t('storefront.checkout.removeCode', { code })}</button></form>`,
  );
  return markup`<details class="summary"${refused === null ? null : markup` open`}>
<summary><span>${t('storefront.checkout.summary')}</span><span>${amount(totals.total)}</span></summary>
<div>${linesOf(look, cartLines(cart, state))}
${
  cart.isPrepared
    ? markup`<p>${t('storefront.checkout.prepared', { storeName: look.storeName })}</p>`
    : markup`<p><a class="link" href="${CART}">${t('storefront.checkout.changeCart')}</a></p>`
}
${automatic.map(
  ({ title, effect }) =>
    markup`<p class="applied"><span><strong>${title}</strong><br><span class="small">${effect}</span></span></p>`,
)}
${applied}
${
  // The prices of an order the store put together are what was agreed on.
  cart.isPrepared
    ? null
    : markup`<form class="code-form" method="post" action="${CHECKOUT}/discount" novalidate>
${field({
  name: 'code',
  label: t('storefront.checkout.discountCode'),
  value: refused?.code ?? '',
  error: refused?.reason,
  autocomplete: 'off',
  maxLength: DISCOUNT_CODE_MAX_LENGTH,
  focused: refused !== null,
})}<button>${t('storefront.checkout.apply')}</button></form>`
}
${totalsOf(
  [
    [t('storefront.checkout.subtotal'), amount(totals.subtotal)],
    totals.discountTotal.amount === 0
      ? null
      : [t('storefront.checkout.discount'), amount(totals.discountTotal)],
    shipping(),
    totals.taxTotal.amount === 0
      ? null
      : [
          t(
            totals.taxesIncluded
              ? 'storefront.checkout.taxesIncluded'
              : 'storefront.checkout.taxes',
          ),
          amount(totals.taxTotal),
        ],
  ],
  amount(totals.total),
  t('storefront.checkout.total'),
)}
</div></details>`;
}

// The steps.

export interface InformationState {
  readonly values: FormValues;
  readonly errors: FieldErrors;
  /** Whose country was changed just now, which keeps the focus. */
  readonly changed: AddressGroup | null;
}

const optionalLabel = ({ t }: PageLook, label: string, required: boolean) =>
  required ? label : t('storefront.account.optional', { label });

/** The fields of one address, as its country asks for them (CHK-003). */
function addressFields(
  look: CheckoutLook,
  group: AddressGroup,
  { values, errors, changed }: InformationState,
): Html {
  const { t, rules } = look;
  const countryName = `${group}.countryCode`;
  const chosen = values[countryName] ?? '';
  const countryCode = isAddressCountry(chosen) ? chosen : look.countryCode;
  const format = addressFormat(countryCode);
  // Many people have one name: it goes in the last.
  const required = new Set<string>([
    'lastName',
    ...(rules.company === 'required' ? ['company'] : []),
    ...format.fields.flatMap((entry) => (entry.required ? [entry.name] : [])),
  ]);
  const names: readonly AddressFormField[] = [
    'firstName',
    'lastName',
    ...(rules.company === 'hidden' ? [] : (['company'] as const)),
    ...format.fields.map(({ name }) => name),
  ];
  const button = `${group}-country`;
  return markup`<div class="fields">
${field({
  name: countryName,
  label: t('storefront.account.countryCode'),
  value: countryCode,
  error: errors[countryName],
  autocomplete: `${group} country`,
  maxLength: 2,
  options: countriesIn(look.locale),
  submits: button,
  focused: changed === group,
  wide: true,
})}
<div class="wide"><button class="plain" id="${button}" name="country" value="${group}" formnovalidate>${t(
    'storefront.checkout.updateCountry',
  )}</button></div>
${names.map((name) => {
  const [token, maxLength] = ADDRESS_FIELDS[name];
  const full = `${group}.${name}`;
  return field({
    name: full,
    label: optionalLabel(look, addressLabel(t, name, format), required.has(name)),
    value: values[full] ?? '',
    error: errors[full],
    autocomplete: `${group} ${token}`,
    maxLength,
    required: required.has(name),
    wide: WIDE_FIELDS.has(name),
    ...(name === 'regionCode'
      ? {
          options: regionOptions(countryCode, look.locale),
          placeholder: t('storefront.account.chooseRegion'),
        }
      : {}),
  });
})}
</div>`;
}

const checkbox = (name: string, label: string, checked: boolean): Html =>
  markup`<label class="check"><input type="checkbox" id="${name}" name="${name}"${
    checked ? markup` checked` : null
  }>${label}</label>`;

/** Contact, delivery address, billing address and what the merchant asks for besides (CHK-011). */
function informationForm(look: CheckoutLook, cart: CartBody, state: InformationState): Html {
  const { t, rules } = look;
  const { values, errors } = state;
  return markup`<form method="post" action="${CHECKOUT}/information" novalidate data-required="${t(
    'storefront.account.required',
  )}">
<fieldset><legend>${t('storefront.checkout.contact')}</legend><div class="fields">
${field({
  name: 'email',
  label: t('storefront.account.email'),
  value: values.email ?? '',
  error: errors.email,
  autocomplete: 'email',
  type: 'email',
  maxLength: 254,
  required: true,
  wide: true,
  invalid: t('storefront.account.invalidEmail'),
})}
${
  rules.phone === 'hidden'
    ? null
    : field({
        name: 'phone',
        label: optionalLabel(look, t('storefront.account.phone'), rules.phone === 'required'),
        value: values.phone ?? '',
        error: errors.phone,
        autocomplete: 'tel',
        type: 'tel',
        maxLength: CUSTOMER_PHONE_MAX_LENGTH,
        required: rules.phone === 'required',
        wide: true,
      })
}</div>
${
  rules.marketingOptIn
    ? checkbox('marketing', t('storefront.checkout.marketing'), values.marketing !== undefined)
    : null
}</fieldset>
${
  cart.requiresShipping
    ? markup`<fieldset><legend>${t('storefront.checkout.delivery')}</legend>
${addressFields(look, 'shipping', state)}</fieldset>
${checkbox('billingSame', t('storefront.checkout.billingSame'), values.billingSame !== undefined)}
<fieldset class="billing"><legend>${t('storefront.checkout.billing')}</legend>
${addressFields(look, 'billing', state)}</fieldset>`
    : null
}
${
  rules.orderNotes
    ? markup`<label for="note">${t('storefront.account.optional', {
        label: t('storefront.checkout.note'),
      })}</label><textarea id="note" name="note" maxlength="${CART_NOTE_MAX_LENGTH}">${values.note ?? ''}</textarea>`
    : null
}
<div class="actions"><button name="save" value="1">${t(
    cart.requiresShipping
      ? 'storefront.checkout.continueToShipping'
      : 'storefront.checkout.continueToPayment',
  )}</button>
<a class="link" href="${CART}">${t('storefront.checkout.backToCart')}</a></div>
</form>`;
}

function informationDone(look: CheckoutLook, cart: CartBody): Html {
  const countries = new Map(countriesIn(look.locale).map(({ value, label }) => [value, label]));
  const address = cart.requiresShipping ? cart.shippingAddress : null;
  const lines = address === null ? [] : envelopeOf(address, countries, look.locale);
  return markup`<p>${cart.email ?? ''}</p>
${lines.length === 0 ? null : markup`<address>${lines.map((line) => markup`<bdi>${line}</bdi><br>`)}</address>`}`;
}

function rateChoices(look: CheckoutLook, { status, rates }: OfferBody): Html {
  const { t, formatters } = look;
  if (status === 'no_zone' || status === 'no_rate') {
    return markup`<p>${t(status === 'no_zone' ? 'storefront.checkout.noZone' : 'storefront.checkout.noRate')}</p>
<p><a class="button" href="${CHECKOUT}?step=information">${t('storefront.checkout.change')}</a></p>`;
  }
  const chosen = rates.find(({ selected }) => selected) ?? rates[0];
  return markup`<form method="post" action="${CHECKOUT}/shipping">
<fieldset><legend>${t('storefront.checkout.chooseRate')}</legend>
${rates.map(
  (rate) =>
    markup`<label class="choice"><input type="radio" name="rate" value="${rate.code}" required${
      rate === chosen ? markup` checked` : null
    }><span class="name"><strong>${rate.name}</strong>${
      rate.deliveryEstimate === '' ? null : markup`<small>${rate.deliveryEstimate}</small>`
    }${
      rate.instructions === '' ? null : markup`<small class="preline">${rate.instructions}</small>`
    }</span><span class="amount">${
      rate.amount.amount === 0
        ? t('storefront.checkout.free')
        : formatters.money(moneyOf(rate.amount))
    }</span></label>`,
)}
</fieldset>
<div class="actions"><button>${t('storefront.checkout.continueToPayment')}</button></div>
</form>`;
}

interface PaymentState {
  /** What the cart can be paid with; `required` is false for one that costs nothing. */
  readonly required: boolean;
  readonly methods: readonly MethodBody[];
  readonly chosen: string | null;
  readonly termsAccepted: boolean;
  readonly termsError: boolean;
}

function payLabel({ t, formatters }: CheckoutLook, cart: CartBody, state: PaymentState): string {
  if (!state.required) return t('storefront.checkout.placeOrder');
  const amount = formatters.money(moneyOf(cart.totals.total));
  return state.methods.every(({ flow }) => flow === 'redirect')
    ? t('storefront.checkout.pay', { amount })
    : t('storefront.checkout.placeOrderFor', { amount });
}

function paymentForm(look: CheckoutLook, cart: CartBody, state: PaymentState): Html {
  const { t, rules, storeName, policies } = look;
  const { required, methods, termsError } = state;
  if (!cart.checkoutReady) {
    return markup`<p class="error">${t('storefront.checkout.unavailable')}</p>
<p><a class="button" href="${CART}">${t('storefront.checkout.changeCart')}</a></p>`;
  }
  if (required && methods.length === 0) {
    return markup`<p>${t('storefront.checkout.noMethods')}</p>`;
  }
  const chosen = methods.find(({ id }) => id === state.chosen) ?? methods[0];
  const { amount } = cart.totals.total;
  return markup`<form method="post" action="${CHECKOUT}/pay">
<input type="hidden" name="total" value="${amount}">
${
  required
    ? markup`<fieldset><legend>${t('storefront.checkout.chooseMethod')}</legend>
${methods.map(
  (method) =>
    markup`<label class="choice"><input type="radio" name="method" value="${method.id}" required${
      method === chosen ? markup` checked` : null
    }><span class="name"><strong>${method.name}</strong><small class="preline">${
      method.flow === 'redirect' ? t('storefront.checkout.redirectHelp') : method.instructions
    }</small>${method.test ? markup`<small>${t('storefront.checkout.testMode')}</small>` : null}</span></label>`,
)}</fieldset>`
    : markup`<p>${t('storefront.checkout.nothingToPay')}</p>`
}
${
  rules.termsRequired
    ? markup`<label class="check"><input type="checkbox" id="terms" name="terms" required${
        state.termsAccepted ? markup` checked` : null
      }${termsError ? markup` aria-invalid="true" aria-describedby="terms-error"` : null}>${t(
        'storefront.checkout.terms',
        { store: storeName },
      )}</label>${
        termsError
          ? markup`<p class="error" id="terms-error">${t('storefront.checkout.termsRequired')}</p>`
          : null
      }${policies.includes('terms') ? markup`<p>${policyLink(t, 'terms')}</p>` : null}`
    : null
}
<div class="actions"><button class="pay">${payLabel(look, cart, state)}</button></div>
</form>`;
}

export type StepState =
  | ({ readonly step: 'information' } & InformationState)
  | { readonly step: 'shipping'; readonly offer: OfferBody }
  | ({ readonly step: 'payment' } & PaymentState);

function stepContent(look: CheckoutLook, cart: CartBody, state: StepState): Html {
  switch (state.step) {
    case 'information':
      return informationForm(look, cart, state);
    case 'shipping':
      return rateChoices(look, state.offer);
    case 'payment':
      return paymentForm(look, cart, state);
  }
}

/** The checkout at the step `state` is about. */
export function checkoutPage(
  look: CheckoutLook,
  cart: CartBody,
  {
    state,
    summary,
    message,
  }: {
    readonly state: StepState;
    readonly summary: SummaryState;
    readonly message: string | null;
  },
): ShopperPage {
  const { t } = look;
  const steps: readonly CheckoutStep[] = cart.requiresShipping
    ? ['information', 'shipping', 'payment']
    : ['information', 'payment'];
  const at = steps.indexOf(state.step);
  const titleOf = (step: CheckoutStep) =>
    step === 'information' && !cart.requiresShipping
      ? t('storefront.checkout.contactOnly')
      : t(`storefront.checkout.${step}`);
  const items = steps.map((step, index) => {
    const title = markup`<h2>${`${look.formatters.number(index + 1)}. ${titleOf(step)}`}</h2>`;
    if (index === at) {
      return markup`<li class="step" aria-current="step">${title}
${stepContent(look, cart, state)}</li>`;
    }
    if (index > at) return markup`<li class="step">${title}</li>`;
    return markup`<li class="step done"><div class="top">${title}
<a class="link" href="${CHECKOUT}?step=${step}">${t('storefront.checkout.changeStep', {
      step: titleOf(step),
    })}</a></div>
${
  step === 'information'
    ? informationDone(look, cart)
    : markup`<p>${cart.shippingRate?.name ?? ''}</p>`
}</li>`;
  });
  return {
    title: t('storefront.checkout.title'),
    style: STYLE,
    script: SCRIPT,
    logo: look.logo,
    images: imagesOf(cartLines(cart, summary)),
    content: markup`<h1>${t('storefront.checkout.title')}</h1>
${problemNotice(message)}
<div class="checkout">
${summaryOf(look, cart, summary)}
<ol class="steps">${items}</ol>
</div>`,
  };
}

/**
 * On the way to the provider's page. A page of its own, not a redirect: browsers let a form's
 * answer lead only where `form-action` allows, which is this store alone.
 */
export function handOffPage(look: CheckoutLook, url: string): ShopperPage {
  const { t } = look;
  const title = t('storefront.checkout.handOffTitle');
  return {
    title,
    logo: look.logo,
    refresh: { url, seconds: 0 },
    // Gateways let nobody pay who does not come from a site registered with them (ADR-024).
    namesOrigin: true,
    content: markup`<h1>${title}</h1>
<p>${t('storefront.checkout.handOff')}</p>
<p><a class="button" href="${url}">${t('storefront.checkout.handOffAction')}</a></p>`,
  };
}

/** While nobody knows yet what became of the payment; asks again by itself, for a while. */
export function pendingPage(
  look: CheckoutLook,
  next: { readonly url: string; readonly seconds: number | null },
): ShopperPage {
  const { t } = look;
  const title = t('storefront.checkout.pendingTitle');
  return {
    title,
    logo: look.logo,
    ...(next.seconds === null ? {} : { refresh: { url: next.url, seconds: next.seconds } }),
    content: markup`<h1>${title}</h1>
<p role="status">${t('storefront.checkout.pending')}</p>
<p><a class="button" href="${next.url}">${t('storefront.checkout.checkAgain')}</a></p>`,
  };
}

const MESSAGES = {
  lost: ['storefront.checkout.lostTitle', 'storefront.checkout.lost'],
  failed: ['storefront.checkout.failedTitle', 'storefront.checkout.failed'],
  noOrder: ['storefront.order.notFoundTitle', 'storefront.order.notFound'],
  orderFailed: ['storefront.order.failedTitle', 'storefront.account.failed'],
} as const;

/** A page that only says something. */
export function noticePage(look: CheckoutLook, kind: keyof typeof MESSAGES): ShopperPage {
  const [title, text] = MESSAGES[kind];
  return {
    title: look.t(title),
    logo: look.logo,
    secret: true,
    content: markup`<h1>${look.t(title)}</h1><p>${look.t(text)}</p>`,
  };
}

// The order.

function orderTotals(look: CheckoutLook, order: OrderBody): Html {
  const { t, formatters } = look;
  const { totals } = order;
  const amount = (value: OrderBody['totals']['total']) => formatters.money(moneyOf(value));
  return totalsOf(
    [
      [t('storefront.checkout.subtotal'), amount(totals.subtotal)],
      ...order.discounts.map(({ code, title, amount: off }): readonly [string, string] => [
        `${t('storefront.checkout.discount')} (${code ?? title})`,
        amount(off),
      ]),
      order.shipping === null
        ? null
        : [
            `${t('storefront.checkout.shippingTotal')} (${order.shipping.title})`,
            order.shipping.amount.amount === 0
              ? t('storefront.checkout.free')
              : amount(order.shipping.amount),
          ],
      ...order.taxes.map(({ title, rate, amount: tax }): readonly [string, string] => [
        t(
          totals.taxesIncluded
            ? 'storefront.order.taxIncludedWithRate'
            : 'storefront.order.taxWithRate',
          { title, rate },
        ),
        amount(tax),
      ]),
    ],
    amount(totals.total),
    t('storefront.checkout.total'),
  );
}

/** What was given back, under the total it is taken from; `null` while that is nothing. */
function refundedOf({ t, formatters }: CheckoutLook, { totals }: OrderBody): Html | null {
  if (totals.refunded.amount === 0) return null;
  return markup`<p class="notice">${t('storefront.order.refundedAmount', {
    amount: formatters.money(moneyOf(totals.refunded)),
  })}</p>`;
}

/** What was sent together, when, and where to follow it (CHK-007). */
function shipmentOf(
  { t, formatters }: CheckoutLook,
  { shippedAt, trackingCompany, trackingNumber, trackingUrl, lines }: Shipment,
  isPickup: boolean,
): Html {
  const carrier = [trackingCompany, trackingNumber].filter((text) => text !== '');
  return markup`<li><p>${t(isPickup ? 'storefront.order.readySince' : 'storefront.order.shipment', {
    date: formatters.dateTime(new Date(shippedAt), 'long'),
  })}${carrier.map((text) => markup`<br><bdi>${text}</bdi>`)}${
    // The platform takes no other address, and the page checks again: staff wrote it.
    /^https?:\/\//i.test(trackingUrl)
      ? markup`<br><a href="${trackingUrl}" rel="noopener noreferrer nofollow">${t('storefront.order.track')}</a>`
      : null
  }</p>
<ul>${lines.map(
    ({ title, variantTitle, quantity }) =>
      markup`<li>${t('storefront.order.shipmentLine', {
        quantity: formatters.number(quantity),
        title: variantTitle === '' ? title : `${title} (${variantTitle})`,
      })}</li>`,
  )}</ul></li>`;
}

/** An order for whoever has its address (CHK-007). */
export function orderPage(
  look: CheckoutLook,
  order: OrderBody,
  /** Where the shopper reviews what was in it. */
  reviewsUrl: string,
): ShopperPage {
  const { t, formatters, locale } = look;
  const countries = new Map(countriesIn(locale).map(({ value, label }) => [value, label]));
  const envelope = (address: NonNullable<OrderBody['shippingAddress']>) =>
    markup`<address>${envelopeOf(address, countries, locale).map((line) => markup`<bdi>${line}</bdi><br>`)}</address>`;
  const lines: SummaryLine[] = order.lines.map((line) => ({ ...line, problem: null }));
  const { shippingAddress, billingAddress, payment } = order;
  const isPickup = order.shipping?.method === 'pickup';
  const delivery = deliveryText(t, order, order.shipping?.method ?? null);
  const fact = (title: string, content: Html) =>
    markup`<section><h2>${title}</h2>${content}</section>`;
  const title = t('storefront.order.title', { name: order.name });
  // Something of it has arrived, or needed no way; the page itself says what can be reviewed.
  const canReview =
    !order.test &&
    order.status !== 'cancelled' &&
    order.financialStatus !== 'refunded' &&
    (order.fulfillments.length > 0 ||
      (order.shippingAddress === null && order.financialStatus === 'paid'));
  return {
    title,
    style: STYLE,
    logo: look.logo,
    images: imagesOf(lines),
    secret: true,
    content: markup`<h1>${title}</h1>
${
  order.status === 'cancelled'
    ? markup`<p class="notice">${t('storefront.order.cancelled')}</p>`
    : markup`<p>${t('storefront.order.thanks')}</p>`
}
${order.test ? markup`<p class="notice">${t('storefront.order.test')}</p>` : null}
<p>${t('storefront.order.placedAt', { date: formatters.dateTime(new Date(order.placedAt), 'long') })}<br>
${t('storefront.order.keep')}</p>
${
  canReview
    ? markup`<p><a class="button" href="${reviewsUrl}">${t('storefront.order.review')}</a></p>`
    : null
}
<div class="facts">
${[
  fact(
    t('storefront.order.payment'),
    markup`<p>${paymentText(t, order)}${payment === null ? null : markup`<br>${payment.name}`}</p>
${
  payment === null || payment.instructions === '' || order.financialStatus !== 'pending'
    ? null
    : markup`<p class="notice preline">${payment.instructions}</p>`
}`,
  ),
  ...(delivery === null
    ? []
    : [
        fact(
          t('storefront.order.fulfillment'),
          markup`<p>${delivery}${
            order.shipping === null ? null : markup`<br>${order.shipping.title}`
          }</p>${
            order.shipping === null || order.shipping.instructions === ''
              ? null
              : markup`<p class="preline">${order.shipping.instructions}</p>`
          }${
            order.fulfillments.length === 0
              ? null
              : markup`
<ul class="shipments">${order.fulfillments.map((shipment) => shipmentOf(look, shipment, isPickup))}</ul>`
          }`,
        ),
      ]),
  fact(
    t('storefront.order.contact'),
    markup`<p>${order.email}${order.phone === '' ? null : markup`<br>${order.phone}`}</p>`,
  ),
  ...(shippingAddress === null
    ? []
    : [
        fact(t('storefront.order.shippingAddress'), envelope(shippingAddress)),
        fact(
          t('storefront.order.billingAddress'),
          billingAddress === null
            ? markup`<p>${t('storefront.order.sameAddress')}</p>`
            : envelope(billingAddress),
        ),
      ]),
  ...(order.note === ''
    ? []
    : [fact(t('storefront.order.note'), markup`<p class="preline">${order.note}</p>`)]),
]}
</div>
<section><h2>${t('storefront.checkout.summary')}</h2>
${linesOf(look, lines)}
${orderTotals(look, order)}${refundedOf(look, order)}</section>`,
  };
}
