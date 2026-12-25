'use client';
// `useShopperForm` (storefront §3.2; CNT-006): sends a contact or newsletter form without leaving the
// page. The form works without it too: the browser posts it to the same address, and the store
// answers with a page of its own.
import { type SubmitEvent, useCallback, useState } from 'react';

import { type ShopperFormOutcome, shopperFormOutcome } from './shopper-form.ts';

export type ShopperFormState = 'idle' | 'sending' | ShopperFormOutcome;

export interface UseShopperForm {
  readonly state: ShopperFormState;
  /** For the form's `onSubmit`. */
  readonly onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
}

export function useShopperForm(): UseShopperForm {
  const [state, setState] = useState<ShopperFormState>('idle');
  const onSubmit = useCallback((event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = new URLSearchParams();
    for (const [name, value] of new FormData(form)) {
      if (typeof value === 'string') body.append(name, value);
    }
    setState('sending');
    void (async () => {
      let outcome: ShopperFormOutcome = 'failed';
      try {
        const response = await fetch(form.action, {
          method: 'POST',
          body,
          headers: { accept: 'application/json' },
        });
        outcome = shopperFormOutcome(await response.json());
      } catch {
        // The network failed, or something else than the store answered.
      }
      if (outcome === 'sent') form.reset();
      setState(outcome);
    })();
  }, []);
  return { state, onSubmit };
}
