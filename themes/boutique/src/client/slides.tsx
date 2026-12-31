'use client';
// Pictures as wide as the page to swipe through (P5-WP10), with a button for each. The strip scrolls, so
// touch, a trackpad and the keyboard work without this script; it only follows and leads.
import { ArrowIcon } from '@sb/theme-base/kit/client';
import { Children, type JSX, type ReactNode, useRef, useState } from 'react';

import type { RailLabels } from './rail.tsx';

export function Slides({
  labels,
  children,
}: {
  /** `slides`: "Show picture 2 of 3", one for each. */
  readonly labels: RailLabels & { readonly slides: readonly string[] };
  readonly children: ReactNode;
}): JSX.Element {
  const trackRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(0);
  // eslint-disable-next-line @eslint-react/no-children-count -- how many the server rendered, no more
  const count = Children.count(children);
  const show = (index: number) => {
    const track = trackRef.current;
    if (track === null) return;
    const direction = document.documentElement.dir === 'rtl' ? -1 : 1;
    track.scrollTo({ left: direction * index * track.clientWidth, behavior: 'smooth' });
  };
  return (
    <div className="slides">
      <div
        className="slides__track"
        ref={trackRef}
        onScroll={({ currentTarget: { scrollLeft, clientWidth } }) => {
          setShown(Math.round(Math.abs(scrollLeft) / Math.max(1, clientWidth)));
        }}
      >
        {children}
      </div>
      {count < 2 ? null : (
        <div className="slides__controls">
          <button
            type="button"
            className="icon-button rail__button--previous slides__arrow"
            aria-label={labels.previous}
            aria-disabled={shown === 0}
            onClick={() => {
              show(Math.max(0, shown - 1));
            }}
          >
            <ArrowIcon />
          </button>
          <div className="slides__dots">
            {labels.slides.map((label, index) => (
              <button
                key={label}
                type="button"
                className="slides__dot"
                aria-label={label}
                aria-current={index === shown}
                onClick={() => {
                  show(index);
                }}
              />
            ))}
          </div>
          <button
            type="button"
            className="icon-button slides__arrow"
            aria-label={labels.next}
            aria-disabled={shown === count - 1}
            onClick={() => {
              show(Math.min(count - 1, shown + 1));
            }}
          >
            <ArrowIcon />
          </button>
        </div>
      )}
    </div>
  );
}
