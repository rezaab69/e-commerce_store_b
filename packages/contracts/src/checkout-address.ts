// The addresses of a checkout: the parts of a customer's (`customers.ts`), whose phone number is
// the checkout's own. Apart from both files, which need it without needing each other.
import { z } from 'zod';

import { CustomerAddressInput } from './customers.ts';

export const CheckoutAddress = z
  .object(CustomerAddressInput.omit({ isDefault: true, phone: true }).shape)
  .meta({
    id: 'CheckoutAddress',
    description:
      'Checked against its country’s format (commerce flows §11.1), and answered normalized.',
  });
