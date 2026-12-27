'use client';

// Counts that somebody arrived at the site: the first step of the sign-up funnel (P7.9.2). Only that
// it happened: no cookie, no identifier and no address is kept, so nobody has to be asked.
import { useEffect } from 'react';

export function Arrival(): null {
  useEffect(() => {
    let cameFromHere = false;
    try {
      cameFromHere = new URL(document.referrer).origin === location.origin;
    } catch {
      // No referrer: they typed the address, or their browser does not say.
    }
    if (!cameFromHere) navigator.sendBeacon('/arrivals');
  }, []);
  return null;
}
