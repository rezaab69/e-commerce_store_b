'use client';
// The way to buy that stays on the screen (P5-WP10): once the buy form has scrolled past, a bar at the
// bottom shows the price of the variant picked and a button that sends the same form.
import { useProduct } from '@sb/theme-base/kit/client';
import { type JSX, type ReactNode, useEffect, useState } from 'react';

export function StickyBuy({
  title,
  prices,
  addLabel,
  soldOutLabel,
}: {
  readonly title: string;
  readonly prices: Readonly<Record<string, ReactNode>>;
  readonly addLabel: string;
  readonly soldOutLabel: string;
}): JSX.Element {
  const { selected, formId } = useProduct();
  const [isPast, setIsPast] = useState(false);
  useEffect(() => {
    const form = document.getElementById(formId);
    if (form === null || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsPast(entry?.isIntersecting === false);
      },
      // What is still below the screen counts as seen, so that only what is above it is past, also for
      // a page that jumps over the form.
      { rootMargin: '0px 0px 1000000px 0px' },
    );
    observer.observe(form);
    return () => {
      observer.disconnect();
    };
  }, [formId]);
  return (
    <div className="sticky-buy" hidden={!isPast}>
      <div className="page-width sticky-buy__inner">
        <div className="sticky-buy__piece">
          <p>{title}</p>
          {selected.options.length === 0 ? null : <p>{selected.options.join(' · ')}</p>}
          {prices[selected.priceKey]}
        </div>
        <button type="submit" form={formId} className="button" disabled={!selected.available}>
          {selected.available ? addLabel : soldOutLabel}
        </button>
      </div>
    </div>
  );
}
