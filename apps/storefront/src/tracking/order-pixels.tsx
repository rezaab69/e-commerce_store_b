'use client';
// The purchase, told to the pixels (SFR-012; P6.5.2). An order's page holds a secret in its address
// and runs no script of others, so it frames this page instead: its own address says nothing, and
// it is told of no other. What was bought comes once, from the cookie the checkout left.
import { useEffect } from 'react';

import { mayTrack, type Tracking } from './consent.ts';
import type { CommerceEvent } from './commerce-events.ts';
import { PURCHASE_PATH } from './paths.ts';
import { visitor } from './visitor.ts';

export function OrderPixels({ tracking }: { readonly tracking: Tracking }): null {
  useEffect(() => {
    const state = visitor();
    const may = (category: 'analytics' | 'marketing') =>
      mayTrack(category, tracking.consent, state);
    if (!may('analytics') && !may('marketing')) return;
    void (async () => {
      const response = await fetch(PURCHASE_PATH, { method: 'POST' });
      if (response.status !== 200) return;
      // Verified boundary: the store's own endpoint (`shopper/tracking.ts`) wrote it.
      const purchase = (await response.json()) as CommerceEvent;
      const { startPixels } = await import('./pixels.ts');
      startPixels(tracking, may)(purchase);
    })().catch(() => {
      // Blocked, or away: the order itself is counted by the store.
    });
  }, [tracking]);
  return null;
}
