'use client';
// Lets what is further down the page enter when it is scrolled to (ADR-031). Only pages with such
// an animation load it. The CSS plays the animation as the page loads: this holds back what is out
// of sight by then, so without it, or with less motion asked for, everything is simply there.
import { useEffect } from 'react';

import { startEntrances } from './scroll-entrances.ts';

export function Entrances({ selectors }: { readonly selectors: readonly string[] }): null {
  const joined = selectors.join(',');
  useEffect(() => startEntrances(window, joined), [joined]);
  return null;
}
