import { fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { LineChart, type LineChartProps } from './line-chart.tsx';

const DAYS = [
  { date: '2026-12-01', value: 3 },
  { date: '2026-12-02', value: 8 },
  { date: '2026-12-03', value: 5 },
];
const BEFORE = DAYS.map(({ date, value }) => ({
  date: date.replace('-12-', '-11-'),
  value: value * 2,
}));

function chart(props: Partial<LineChartProps> = {}): void {
  render(
    <LineChart
      title="Orders"
      days={DAYS}
      format={(value) => `${String(value)} orders`}
      formatShort={String}
      formatDay={(date) => date.slice(5)}
      labels={{
        asTable: 'As a table',
        current: 'Now',
        day: 'Day',
        explore: 'Explore orders',
        previous: 'Before',
        value: (day, value) => `${day}: ${value}`,
      }}
      {...props}
    />,
  );
}

const spoken = () => screen.getByRole('slider').getAttribute('aria-valuetext');

describe('a line chart', () => {
  it('is explored by arrow key, in the direction of reading', async () => {
    const user = userEvent.setup();
    chart();
    expect(spoken()).toBe('12-03: 5 orders');
    await user.tab();
    await user.keyboard('{ArrowLeft}');
    expect(spoken()).toBe('12-02: 8 orders');
    await user.keyboard('{Home}{ArrowLeft}');
    expect(spoken()).toBe('12-01: 3 orders');
    await user.keyboard('{End}x');
    expect(spoken()).toBe('12-03: 5 orders');
  });

  it('runs the other way right to left', async () => {
    const user = userEvent.setup();
    chart({ isRtl: true });
    await user.tab();
    await user.keyboard('{ArrowRight}');
    expect(spoken()).toBe('12-02: 8 orders');
  });

  it('shows the day under the pointer', () => {
    chart();
    const plot = screen.getByRole('slider');
    plot.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    fireEvent.pointerMove(plot, { clientX: 48 });
    expect(spoken()).toBe('12-02: 8 orders');
    fireEvent.pointerLeave(plot);
    expect(spoken()).toBe('12-03: 5 orders');
  });

  it('has its numbers as a table, with the days before beside them', () => {
    chart({ previousDays: BEFORE });
    const table = within(screen.getByRole('table', { hidden: true }));
    expect(
      table.getAllByRole('columnheader', { hidden: true }).map((cell) => cell.textContent),
    ).toEqual(['Day', 'Now', 'Before']);
    expect(table.getByText('16 orders')).toBeTruthy();
  });

  it('says that there is nothing yet instead of drawing a line along the bottom', () => {
    const labels = {
      asTable: 'As a table',
      current: 'Now',
      day: 'Day',
      explore: 'Explore orders',
      value: (day: string, value: string) => `${day}: ${value}`,
      empty: 'No orders yet',
    };
    const nothing = DAYS.map(({ date }) => ({ date, value: 0 }));
    chart({ labels, days: nothing, previousDays: nothing });
    const region = screen.getByRole('region', { name: 'Orders' });
    expect(within(region).getByText('No orders yet')).toBeTruthy();
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('is drawn while the days before had something', () => {
    chart({
      days: DAYS.map(({ date }) => ({ date, value: 0 })),
      previousDays: BEFORE,
    });
    expect(screen.getByRole('slider')).toBeTruthy();
  });

  it('needs no key and no second column for one line', () => {
    chart({ headline: <p>16 in all</p> });
    expect(screen.queryByText('Before')).toBeNull();
    expect(screen.getByText('16 in all')).toBeTruthy();
  });
});
