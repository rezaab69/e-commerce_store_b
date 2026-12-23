// The way from the cart to the checkout, which is a page of the platform and not of the theme.
import { Link } from '@sb/theme-sdk';
import type { JSX } from 'react';

import { t } from '../text.ts';

export function CheckoutLink(): JSX.Element {
  return (
    <Link to="/checkout" className="button button--full">
      {t('cart.checkout')}
    </Link>
  );
}
