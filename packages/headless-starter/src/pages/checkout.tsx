// The checkout on one page: who and where, then how it is sent, then how it is paid. Card data
// never comes here: a provider asks for it on its own page.
import type {
  Cart,
  CheckoutPaymentMethod,
  CheckoutPaymentMethods,
  ShippingOffer,
} from '@sb/sdk/storefront';
import { type JSX, type SubmitEvent, useCallback, useMemo, useState } from 'react';

import { useShop } from '../context.ts';
import { countriesIn } from '../countries.ts';
import { Load, messageOf } from '../loading.tsx';
import { go } from '../navigation.tsx';
import type { Contact } from '../shop.ts';
import { TEXT } from '../text.ts';
import { Totals } from '../totals.tsx';

interface Offers {
  readonly shipping: ShippingOffer;
  readonly payment: CheckoutPaymentMethods;
}

export function CheckoutPage(): JSX.Element {
  const { cart, setCart, shop } = useShop();
  const [offers, setOffers] = useState<Offers | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  /** One thing at a time, and what went wrong with it. */
  const attempt = async (work: () => Promise<void>) => {
    setIsBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setIsBusy(false);
    }
  };
  if (cart === null || cart.lines.length === 0) return <p>{TEXT.empty}</p>;
  const located = (contact: Contact) =>
    attempt(async () => {
      setOffers(null);
      setCart(await shop.setContact(contact));
      const shipping = await shop.shipping();
      const [cheapest] = shipping.rates;
      if (cheapest !== undefined) setCart(await shop.chooseShipping(cheapest.code));
      setOffers({ shipping, payment: await shop.paymentMethods() });
    });
  return (
    <>
      <h1>{TEXT.checkout}</h1>
      <fieldset className="stack" disabled={isBusy}>
        <ContactForm cart={cart} onSubmit={(contact) => void located(contact)} />
        {offers === null ? null : (
          <Payment
            cart={cart}
            offers={offers}
            onRate={(code) =>
              void attempt(async () => {
                setCart(await shop.chooseShipping(code));
              })
            }
            onPay={(method, termsAccepted) =>
              void attempt(async () => {
                const paid = await shop.pay({
                  method,
                  termsAccepted,
                  total: cart.totals.total,
                  returnUrl: `${location.origin}/checkout/return`,
                });
                if (paid.kind === 'redirect') {
                  location.assign(paid.url);
                  return;
                }
                setCart(null);
                go(`/orders/${paid.token}`);
              })
            }
          />
        )}
      </fieldset>
      {problem === null ? null : <p role="alert">{problem}</p>}
    </>
  );
}

function ContactForm({
  cart,
  onSubmit,
}: {
  readonly cart: Cart;
  readonly onSubmit: (contact: Contact) => void;
}): JSX.Element {
  const { store } = useShop();
  const countries = useMemo(() => countriesIn(store.defaultLocale), [store.defaultLocale]);
  const known = cart.shippingAddress;
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => {
      const value = data.get(name);
      return typeof value === 'string' ? value.trim() : '';
    };
    onSubmit({
      email: text('email'),
      address: {
        firstName: text('firstName'),
        lastName: text('lastName'),
        address1: text('address1'),
        city: text('city'),
        regionCode: text('regionCode'),
        postalCode: text('postalCode'),
        countryCode: text('countryCode'),
      },
    });
  };
  const field = (name: string, label: string, autoComplete: string, value = '', needed = true) => (
    <label>
      {label}
      <input
        name={name}
        type={name === 'email' ? 'email' : 'text'}
        autoComplete={autoComplete}
        defaultValue={value}
        required={needed}
      />
    </label>
  );
  return (
    <form className="stack" onSubmit={submit}>
      <h2>{TEXT.contact}</h2>
      {field('email', TEXT.email, 'email', cart.email ?? '')}
      {field('firstName', TEXT.firstName, 'given-name', known?.firstName, false)}
      {field('lastName', TEXT.lastName, 'family-name', known?.lastName)}
      {field('address1', TEXT.address, 'address-line1', known?.address1)}
      {field('city', TEXT.city, 'address-level2', known?.city, false)}
      {field('regionCode', TEXT.region, 'address-level1', known?.regionCode, false)}
      {field('postalCode', TEXT.postalCode, 'postal-code', known?.postalCode, false)}
      <label>
        {TEXT.country}
        <select
          name="countryCode"
          autoComplete="country"
          defaultValue={known?.countryCode ?? store.countryCode}
        >
          {countries.map(({ code, name }) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <button type="submit">{TEXT.toShipping}</button>
    </form>
  );
}

function Payment({
  cart,
  offers: { payment, shipping },
  onRate,
  onPay,
}: {
  readonly cart: Cart;
  readonly offers: Offers;
  readonly onRate: (code: string) => void;
  readonly onPay: (method: CheckoutPaymentMethod | null, termsAccepted: boolean) => void;
}): JSX.Element {
  const { money, store } = useShop();
  const [methodId, setMethodId] = useState(payment.data[0]?.id);
  const method = payment.data.find(({ id }) => id === methodId) ?? null;
  if (cart.requiresShipping && shipping.rates.length === 0) return <p>{TEXT.noShipping}</p>;
  if (payment.required && method === null) return <p>{TEXT.noPayment}</p>;
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        const accepted = new FormData(event.currentTarget).get('terms') === 'on';
        onPay(payment.required ? method : null, accepted);
      }}
    >
      {shipping.rates.length === 0 ? null : (
        <fieldset className="choices">
          <legend>{TEXT.shipping}</legend>
          {shipping.rates.map(({ amount, code, deliveryEstimate, name }) => (
            <label key={code}>
              <input
                type="radio"
                name="rate"
                checked={cart.shippingRate?.code === code}
                onChange={() => {
                  onRate(code);
                }}
              />
              {name} {deliveryEstimate} – {money(amount)}
            </label>
          ))}
        </fieldset>
      )}
      {payment.required ? (
        <fieldset className="choices">
          <legend>{TEXT.payment}</legend>
          {payment.data.map(({ id, instructions, name }) => (
            <label key={id}>
              <input
                type="radio"
                name="method"
                checked={id === methodId}
                onChange={() => {
                  setMethodId(id);
                }}
              />
              {name} {instructions}
            </label>
          ))}
        </fieldset>
      ) : null}
      <Totals totals={cart.totals} />
      {store.checkout.termsRequired ? (
        <label className="check">
          <input type="checkbox" name="terms" required /> {TEXT.terms}
        </label>
      ) : null}
      <button type="submit">{TEXT.pay(money(cart.totals.total))}</button>
    </form>
  );
}

/** Where a provider sends the shopper back to. */
export function ReturnPage(): JSX.Element {
  const { setCart, shop } = useShop();
  const load = useCallback(async () => {
    const token = await shop.finish(location.search);
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- asks whether there is one, and compares it with no secret
    if (token === null) return;
    setCart(null);
    go(`/orders/${token}`);
  }, [setCart, shop]);
  return (
    <Load load={load} label={TEXT.returning}>
      {() => <p>{TEXT.pending}</p>}
    </Load>
  );
}
