// A ranked list with a bar for each entry (P6.4.3): the steps of the funnel, products, sources. Every
// value is written beside its bar, so nothing is told by length alone.
import type { JSX, ReactNode } from 'react';

export interface BarItem {
  readonly key: string;
  readonly name: ReactNode;
  readonly note?: string;
  readonly value: number;
  /** The value as it is read. */
  readonly text: string;
}

export function BarList({
  id,
  title,
  description,
  items,
  empty,
}: {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly items: readonly BarItem[];
  /** Said instead of the list when there is nothing in it. */
  readonly empty: string;
}): JSX.Element {
  const largest = Math.max(1, ...items.map(({ value }) => value));
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface-raised p-4 shadow-sm md:p-6"
    >
      <div>
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {description === undefined ? null : <p className="text-sm text-fg-muted">{description}</p>}
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-fg-muted">{empty}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {items.map(({ key, name, note, value, text }) => (
            <li key={key} className="flex flex-col gap-1.5 text-sm">
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0 break-words">
                  <bdi>{name}</bdi>
                  {note === undefined ? null : <bdi className="ms-2 text-fg-muted">{note}</bdi>}
                </span>
                <span className="font-medium tabular-nums">{text}</span>
              </span>
              <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-surface-sunken">
                <span
                  className="block h-full rounded-full bg-chart"
                  style={{ inlineSize: `${String((value * 100) / largest)}%` }}
                />
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
