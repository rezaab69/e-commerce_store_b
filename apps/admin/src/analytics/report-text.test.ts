import { describe, expect, it } from 'vitest';

import { csvOf, type Report } from './report-text.ts';

const REPORT: Report = {
  report: 'sales_by_source',
  from: '2026-12-01',
  to: '2026-12-31',
  currency: 'EUR',
  columns: [
    { name: 'source', type: 'text' },
    { name: 'campaign', type: 'text' },
    { name: 'orders', type: 'count' },
    { name: 'sales', type: 'money' },
  ],
  rows: [
    ['instagram', 'Yalda, "the longest"', 3, 123_456],
    ['=HYPERLINK("https://evil.example")', null, 1, 5],
    ['direct', '-1', 0, 0],
  ],
  isTruncated: false,
};

describe('a report as a CSV file (P6.4.4)', () => {
  it('is quoted where it must be, and runs nothing in a spreadsheet', () => {
    expect(csvOf(REPORT, ({ name }) => name)).toBe(
      [
        '\u{FEFF}source,campaign,orders,sales (EUR)',
        'instagram,"Yalda, ""the longest""",3,1234.56',
        `"'=HYPERLINK(""https://evil.example"")",,1,0.05`,
        "direct,'-1,0,0.00",
        '',
      ].join('\r\n'),
    );
  });

  it('has no decimals in a currency without them', () => {
    const yen = { ...REPORT, currency: 'JPY', rows: [['x', null, 1, 1_200]] };
    expect(csvOf(yen, ({ name }) => name)).toContain('x,,1,1200\r\n');
  });
});
