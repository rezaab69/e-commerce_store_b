'use client';
// The time left until an instant, counted in the shopper's browser: the page itself is the same for
// everyone and may have been rendered minutes ago. Without JavaScript the date stands alone.
import { type JSX, useSyncExternalStore } from 'react';

export interface CountdownLabels {
  readonly days: string;
  readonly hours: string;
  readonly minutes: string;
  readonly seconds: string;
}

const SECOND = 1_000;
const UNITS = [
  ['days', 86_400],
  ['hours', 3_600],
  ['minutes', 60],
  ['seconds', 1],
] as const;

/** Every whole second, for every countdown of the page. */
function everySecond(listener: () => void): () => void {
  const timer = setInterval(listener, SECOND);
  return () => {
    clearInterval(timer);
  };
}

/** The seconds left, `null` on the server, whose clock is not the shopper's. */
function useSecondsLeft(until: string): number | null {
  const end = Date.parse(until);
  return useSyncExternalStore(
    everySecond,
    // eslint-disable-next-line no-restricted-syntax -- the shopper's own clock is what counts here
    () => Math.max(0, Math.ceil((end - Date.now()) / SECOND)),
    () => null,
  );
}

export function Countdown({
  until,
  labels,
  over,
}: {
  readonly until: string;
  readonly labels: CountdownLabels;
  /** What stands there once the time is over. */
  readonly over: string;
}): JSX.Element | null {
  const left = useSecondsLeft(until);
  if (left === null) return null;
  if (left === 0) return <p className="countdown__over">{over}</p>;
  let rest = left;
  const parts = UNITS.map(([unit, seconds]) => {
    const count = Math.floor(rest / seconds);
    rest -= count * seconds;
    return { unit, count };
  });
  return (
    // A timer is not read out as it changes; a shopper who moves to it hears the time left.
    <div role="timer">
      <dl className="countdown">
        {parts.map(({ unit, count }) => (
          <div key={unit} className="countdown__part">
            <dt>{labels[unit]}</dt>
            <dd>{count}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
