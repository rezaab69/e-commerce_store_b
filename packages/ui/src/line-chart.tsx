// A figure by day, alone or beside the same figure of the days before (P6.4.3, P7.4.7): lines on
// one axis, a value for every day under the pointer or by arrow key, and the numbers as a table for
// whoever would rather read them. Time runs with the reading direction. It has an entry of its own,
// `@sb/ui/line-chart`, so that only pages with a chart load it.
import {
  type JSX,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useId,
  useState,
} from 'react';

import { ChartLineIcon } from 'lucide-react';

import { axisTicks } from './axis-ticks.ts';
import { cn } from './cn.ts';
import { EmptyState } from './components/page.tsx';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './components/table.tsx';

export interface ChartDay {
  readonly date: string;
  readonly value: number;
}

export interface LineChartLabels {
  readonly asTable: string;
  readonly current: string;
  readonly day: string;
  readonly explore: string;
  readonly previous?: string;
  /** What a screen reader says of the day it is on. */
  readonly value: (day: string, value: string) => string;
  /** In place of lines along the bottom, when every day is nothing. */
  readonly empty?: string;
}

export interface LineChartProps {
  readonly title: string;
  readonly labels: LineChartLabels;
  readonly isRtl?: boolean;
  /** Beside the title, such as what the days come to. */
  readonly headline?: ReactNode;
  readonly days: readonly ChartDay[];
  /** As many days as `days`; without them the chart has one line, and no key to it. */
  readonly previousDays?: readonly ChartDay[];
  readonly format: (value: number) => string;
  /** The value on the axis, shortened. */
  readonly formatShort: (value: number) => string;
  readonly formatDay: (date: string) => string;
}

const HUNDRED = 100;

/** Where a day stands, from the start of the plot to its end, in percent. */
const along = (index: number, count: number) =>
  count < 2 ? HUNDRED / 2 : (index * HUNDRED) / (count - 1);

const pointsOf = (days: readonly ChartDay[], top: number) =>
  days
    .map(
      ({ value }, index) =>
        `${String(along(index, days.length))},${String(HUNDRED - (value * HUNDRED) / top)}`,
    )
    .join(' ');

function Key({ isBefore, label }: { readonly isBefore: boolean; readonly label: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden
        className={cn('h-0.5 w-4 rounded-full', isBefore ? 'bg-chart-before' : 'bg-chart')}
      />
      {label}
    </span>
  );
}

export function LineChart({
  title,
  labels,
  isRtl = false,
  headline,
  days,
  previousDays,
  format,
  formatShort,
  formatDay,
}: LineChartProps): JSX.Element {
  const titleId = useId();
  const [active, setActive] = useState<number | null>(null);
  const last = days.length - 1;
  const ticks = axisTicks(
    Math.max(0, ...[...days, ...(previousDays ?? [])].map(({ value }) => value)),
  );
  const top = ticks.at(-1) ?? 1;
  const shown = active === null ? null : Math.min(active, last);
  const day = shown === null ? undefined : days[shown];
  const before = shown === null ? undefined : previousDays?.[shown];
  const height = (value: number) => (value * HUNDRED) / top;

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - box.left) / box.width;
    const index = Math.round((isRtl ? 1 - share : share) * last);
    setActive(Math.min(last, Math.max(0, index)));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = shown ?? last;
    const forward = isRtl ? 'ArrowLeft' : 'ArrowRight';
    const back = isRtl ? 'ArrowRight' : 'ArrowLeft';
    const next = { [forward]: from + 1, [back]: from - 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.min(last, Math.max(0, next)));
  };
  const spoken = days[shown ?? last];

  if (
    labels.empty !== undefined &&
    [...days, ...(previousDays ?? [])].every(({ value }) => value === 0)
  ) {
    return (
      <section
        aria-labelledby={titleId}
        className="flex min-w-0 flex-col rounded-lg border border-border bg-surface-raised p-4 shadow-sm md:p-6"
      >
        <h2 id={titleId} className="text-base font-semibold">
          {title}
        </h2>
        <EmptyState
          variant="inset"
          className="min-h-48 flex-1 justify-center"
          icon={<ChartLineIcon aria-hidden />}
          title={labels.empty}
        />
      </section>
    );
  }

  return (
    <section
      aria-labelledby={titleId}
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface-raised p-4 shadow-sm md:p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={titleId} className="text-base font-semibold">
          {title}
        </h2>
        {headline}
        {previousDays === undefined ? null : (
          <p className="flex flex-wrap gap-x-4 text-sm text-fg-muted">
            <Key isBefore={false} label={labels.current} />
            <Key isBefore label={labels.previous ?? ''} />
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <div
          aria-hidden
          className="flex h-48 flex-col-reverse justify-between text-end text-xs text-fg-muted tabular-nums"
        >
          {ticks.map((tick) => (
            <span key={tick} className="flex h-0 items-center justify-end">
              {formatShort(tick)}
            </span>
          ))}
        </div>
        <div
          role="slider"
          tabIndex={0}
          aria-label={labels.explore}
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={shown ?? last}
          aria-valuetext={
            spoken === undefined
              ? undefined
              : labels.value(formatDay(spoken.date), format(spoken.value))
          }
          className="relative h-48 min-w-0 flex-1 touch-pan-y"
          onPointerMove={onPointerMove}
          onPointerLeave={() => {
            setActive(null);
          }}
          onFocus={(event) => {
            if (event.currentTarget.matches(':focus-visible')) setActive(last);
          }}
          onBlur={() => {
            setActive(null);
          }}
          onKeyDown={onKeyDown}
        >
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute inset-x-0 border-t border-border"
              style={{ insetBlockEnd: `${String(height(tick))}%` }}
            />
          ))}
          <svg
            aria-hidden
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible rtl:-scale-x-100"
          >
            {days.length < 2 ? null : (
              <polygon
                points={`0,100 ${pointsOf(days, top)} 100,100`}
                className="fill-chart"
                fillOpacity={0.1}
              />
            )}
            {[
              { series: previousDays ?? [], className: 'stroke-chart-before' },
              { series: days, className: 'stroke-chart' },
            ].map(({ series, className }) => (
              <polyline
                key={className}
                points={pointsOf(series, top)}
                className={cn('fill-none', className)}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          {shown === null || day === undefined ? null : (
            <span
              className="absolute inset-y-0 border-s border-border-strong"
              style={{ insetInlineStart: `${String(along(shown, days.length))}%` }}
            />
          )}
          {[
            { point: before, className: 'bg-chart-before' },
            { point: day ?? days.at(-1), className: 'bg-chart' },
          ].map(({ point, className }) =>
            point === undefined ? null : (
              <span
                key={className}
                className={cn(
                  'absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-surface-raised rtl:translate-x-1/2',
                  className,
                )}
                style={{
                  insetInlineStart: `${String(along(shown ?? last, days.length))}%`,
                  insetBlockEnd: `${String(height(point.value))}%`,
                }}
              />
            ),
          )}
          {shown === null || day === undefined ? null : (
            <div
              className="pointer-events-none absolute top-0 z-10 flex w-max flex-col gap-1 rounded-md border border-border bg-surface-raised p-2 text-sm shadow-md"
              // On the side with room for it.
              style={
                shown * 2 > last
                  ? {
                      insetInlineEnd: `calc(${String(HUNDRED - along(shown, days.length))}% + 0.75rem)`,
                    }
                  : { insetInlineStart: `calc(${String(along(shown, days.length))}% + 0.75rem)` }
              }
            >
              {[day, before].map((point, index) =>
                point === undefined ? null : (
                  <span key={point.date} className="flex items-center gap-2">
                    <span
                      className={cn(
                        'h-0.5 w-3 rounded-full',
                        index === 0 ? 'bg-chart' : 'bg-chart-before',
                      )}
                    />
                    <strong className="font-semibold">{format(point.value)}</strong>
                    <span className="text-fg-muted">{formatDay(point.date)}</span>
                  </span>
                ),
              )}
            </div>
          )}
        </div>
      </div>
      <p aria-hidden className="flex justify-between ps-12 text-xs text-fg-muted">
        {days.slice(0, 1).map(({ date }) => (
          <span key={date}>{formatDay(date)}</span>
        ))}
        {days
          .slice(1)
          .slice(-1)
          .map(({ date }) => (
            <span key={date}>{formatDay(date)}</span>
          ))}
      </p>
      <details className="text-sm">
        <summary className="w-fit cursor-pointer text-fg-muted hover:text-fg">
          {labels.asTable}
        </summary>
        <div className="mt-2 max-h-80 overflow-y-auto">
          <Table>
            <TableCaption className="sr-only">{title}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{labels.day}</TableHead>
                <TableHead scope="col">{labels.current}</TableHead>
                {previousDays === undefined ? null : (
                  <TableHead scope="col">{labels.previous}</TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {days.map(({ date, value }, index) => (
                <TableRow key={date}>
                  <TableCell>{formatDay(date)}</TableCell>
                  <TableCell className="tabular-nums">{format(value)}</TableCell>
                  {previousDays === undefined ? null : (
                    <TableCell className="tabular-nums">
                      {format(previousDays[index]?.value ?? 0)}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </details>
    </section>
  );
}
