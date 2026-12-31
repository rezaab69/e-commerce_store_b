'use client';
// A row that scrolls sideways (P5-WP10): by touch, by the keyboard, and with two buttons where it is wider
// than the screen. It never moves by itself (WCAG 2.2.2).
import { ArrowIcon } from '@sb/theme-base/kit/client';
import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react';

export interface RailLabels {
  readonly previous: string;
  readonly next: string;
}

export function Rail({
  className,
  labels,
  children,
}: {
  readonly className: string;
  readonly labels: RailLabels;
  readonly children: ReactNode;
}): JSX.Element {
  const trackRef = useRef<HTMLDivElement>(null);
  const [ends, setEnds] = useState({ start: true, end: true });
  useEffect(() => {
    const track = trackRef.current;
    if (track === null) return undefined;
    const look = () => {
      // Negative where the page runs from right to left.
      const at = Math.abs(track.scrollLeft);
      const start = at <= 1;
      const end = at + track.clientWidth >= track.scrollWidth - 1;
      setEnds((was) => (was.start === start && was.end === end ? was : { start, end }));
    };
    look();
    track.addEventListener('scroll', look, { passive: true });
    window.addEventListener('resize', look);
    return () => {
      track.removeEventListener('scroll', look);
      window.removeEventListener('resize', look);
    };
  }, []);
  const move = (by: 1 | -1) => {
    const track = trackRef.current;
    if (track === null) return;
    const direction = document.documentElement.dir === 'rtl' ? -by : by;
    track.scrollBy({ left: direction * track.clientWidth, behavior: 'smooth' });
  };
  return (
    <div className={`rail ${className}`}>
      <div className="rail__track" ref={trackRef}>
        {children}
      </div>
      {ends.start && ends.end ? null : (
        <div className="rail__buttons">
          <button
            type="button"
            className="icon-button rail__button rail__button--previous"
            aria-label={labels.previous}
            aria-disabled={ends.start}
            onClick={() => {
              move(-1);
            }}
          >
            <ArrowIcon />
          </button>
          <button
            type="button"
            className="icon-button rail__button"
            aria-label={labels.next}
            aria-disabled={ends.end}
            onClick={() => {
              move(1);
            }}
          >
            <ArrowIcon />
          </button>
        </div>
      )}
    </div>
  );
}
