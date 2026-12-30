import { currentStore, defineSection, Link } from '@sb/theme-sdk';
import { STORE_PASSWORD_FORM } from '@sb/theme-sdk/client';

import { CartLines } from '../client/cart.tsx';
import { t } from '../text.ts';
import { SearchForm } from './search.tsx';

export const cartMain = defineSection({
  type: 'cart-main',
  name: 'sections.cartMain',
  templates: ['cart'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.cartMain' }],
  Component: () => (
    <section className="wrap stack">
      <h1>{t('cart.title')}</h1>
      <CartLines
        labels={{
          loading: t('cart.loading'),
          unavailable: t('cart.unavailable'),
          empty: t('cart.empty'),
          quantity: t('product.quantity'),
          remove: t('cart.remove'),
          total: t('cart.total'),
        }}
        checkout={
          <Link to="/checkout" className="button">
            {t('cart.checkout')}
          </Link>
        }
      />
    </section>
  ),
});

/** What visitors see of a store that is not open yet; it has neither header nor footer. */
export const passwordMain = defineSection({
  type: 'password-main',
  name: 'sections.passwordMain',
  templates: ['password'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.passwordMain' }],
  Component: ({ route }) => {
    const refused = route.searchParams[STORE_PASSWORD_FORM.refusedParameter] !== undefined;
    return (
      <section className="wrap stack narrow">
        <h1>{currentStore().name}</h1>
        <p>{t('password.text')}</p>
        <form action={STORE_PASSWORD_FORM.action} method="post" className="stack">
          <label className="field">
            {t('password.label')}
            <input
              className="input"
              type="password"
              name={STORE_PASSWORD_FORM.field}
              autoComplete="off"
              required
            />
          </label>
          {refused ? <p role="alert">{t('password.wrong')}</p> : null}
          <button type="submit" className="button">
            {t('password.enter')}
          </button>
        </form>
      </section>
    );
  },
});

export const notFoundMain = defineSection({
  type: 'not-found-main',
  name: 'sections.notFoundMain',
  templates: ['404'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.notFoundMain' }],
  Component: () => (
    <section className="wrap stack">
      <h1>{t('notFound.title')}</h1>
      <SearchForm />
      <Link to="/">{t('notFound.home')}</Link>
    </section>
  ),
});
