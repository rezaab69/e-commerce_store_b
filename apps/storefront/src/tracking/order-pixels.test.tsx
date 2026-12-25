// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OrderPixels } from './order-pixels.tsx';

const TRACKING = {
  consent: 'everywhere',
  googleAnalyticsId: '',
  metaPixelId: '12345678',
  tagManagerId: '',
} as const;
const ID = '7b0c1a52-3f44-4a4e-9a51-0d1f2f3a4b5c';
const PURCHASE = {
  type: 'purchase',
  orderId: '#1001',
  currency: 'EUR',
  value: 34.9,
  items: [{ id: 'var_1', quantity: 2 }],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.head.replaceChildren();
  document.cookie = 'sb_consent=; Max-Age=0; Path=/';
});

describe('the purchase, told to pixels (SFR-012)', () => {
  it('is asked for and told only with consent', async () => {
    const request = vi.fn(() => Promise.resolve(Response.json(PURCHASE)));
    vi.stubGlobal('fetch', request);
    render(<OrderPixels tracking={TRACKING} />);
    expect(request).not.toHaveBeenCalled();
    cleanup();

    document.cookie = `sb_consent=1.01.${ID}; Path=/`;
    render(<OrderPixels tracking={TRACKING} />);
    await waitFor(() => {
      expect(window.fbq?.queue).toContainEqual([
        'track',
        'Purchase',
        expect.objectContaining({ value: 34.9, content_ids: ['var_1'] }),
        { eventID: '#1001' },
      ]);
    });
  });
});
