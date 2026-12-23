import { css, defineSection, Link, s } from '@sb/theme-sdk';

import { CartContents } from '../client/cart.tsx';
import { cartLabels } from '../components/cart-labels.ts';
import { CheckoutLink } from '../components/checkout-link.tsx';
import { t } from '../text.ts';

/**
 * The cart's page (P4.2.4). The server renders the same page for everyone; the shopper's cart
 * arrives in the browser (storefront §9), so without JavaScript the page says what it needs.
 */
export const mainCart = defineSection({
  type: 'main-cart',
  name: 'sections.mainCart.name',
  templates: ['cart'],
  maxPerTemplate: 1,
  settings: {
    showNote: s.checkbox({ label: 'sections.mainCart.settings.showNote' }),
    showDiscountCode: s.checkbox({
      label: 'sections.mainCart.settings.showDiscountCode',
      default: true,
    }),
  },
  presets: [{ name: 'sections.mainCart.name' }],
  Component: ({ settings }) => (
    <section className="section">
      <div className="page-width cart-page">
        <h1>{t('cart.title')}</h1>
        <noscript>
          <p className="notice">{t('cart.needsScript')}</p>
        </noscript>
        <CartContents
          labels={cartLabels()}
          showNote={settings.showNote}
          showDiscountCode={settings.showDiscountCode}
          checkout={<CheckoutLink />}
          emptyAction={
            <p>
              <Link to="/collections" className="button button--secondary">
                {t('notFound.continue')}
              </Link>
            </p>
          }
        />
      </div>
    </section>
  ),
  styles: css`
    .cart-page {
      max-inline-size: 56rem;
    }
    /* Without scripts the cart never arrives: only the message above it is true. */
    @media (scripting: none) {
      .cart-page > .cart {
        display: none;
      }
    }
  `,
});
