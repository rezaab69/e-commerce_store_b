import { afterEach, expect, it, vi } from 'vitest';

import { logEvent } from './log.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

it('writes one line of JSON', () => {
  const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  logEvent('warn', 'api.failed', { what: 'plans' }, new TypeError('no answer'));
  logEvent('info', 'started');
  expect(write.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown)).toEqual([
    {
      level: 'warn',
      service: 'web',
      event: 'api.failed',
      what: 'plans',
      err: { type: 'TypeError', message: 'no answer' },
    },
    { level: 'info', service: 'web', event: 'started' },
  ]);
});
