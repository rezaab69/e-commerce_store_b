import { describe, expect, it } from 'vitest';

import type { DeadLetter } from '../queue/dead-letters.ts';
import {
  EVENTS_USAGE,
  type EventsCommandDependencies,
  runEventsCommand,
} from './events-command.ts';

const letter: DeadLetter & { readonly id: string } = {
  id: 'events-evt-search.index-1',
  queue: 'events',
  name: 'events.deliver',
  jobId: 'evt-search.index-1',
  data: { subscriber: 'search.index' },
  reason: 'index unavailable',
  attemptsMade: 8,
  failedAt: '2026-12-08T10:00:00.000Z',
};

function world(letters: (DeadLetter & { readonly id: string })[] = [letter]): {
  readonly deps: EventsCommandDependencies;
  readonly lines: string[];
  readonly retried: string[];
} {
  const lines: string[] = [];
  const retried: string[] = [];
  const known = (id: string): boolean => letters.some((entry) => entry.id === id);
  return {
    lines,
    retried,
    deps: {
      outbox: () => Promise.resolve({ unpublished: 3, claimed: 1, oldestSeconds: 42 }),
      queueCounts: () =>
        Promise.resolve({ events: { waiting: 2, failed: 0 }, 'dead-letter': { waiting: 1 } }),
      deadLetters: {
        list: () => Promise.resolve(letters),
        retry: (id) => {
          retried.push(id);
          return Promise.resolve(known(id));
        },
        discard: (id) => Promise.resolve(known(id)),
      },
      republish: (hours) => Promise.resolve(hours * 10),
      print: (line) => lines.push(line),
    },
  };
}

describe('pnpm events', () => {
  it('shows the outbox and the queues by default', async () => {
    const { deps, lines } = world();

    expect(await runEventsCommand([], deps)).toBe(0);
    expect(lines).toEqual([
      'outbox: 3 unpublished (1 claimed), oldest 42 s',
      'events: waiting 2, failed 0',
      'dead-letter: waiting 1',
    ]);
  });

  it('lists the dead letters with their reason and data', async () => {
    const full = world();
    const empty = world([]);

    await runEventsCommand(['dead-letters'], full.deps);
    await runEventsCommand(['dead-letters'], empty.deps);

    expect(full.lines).toEqual([
      'events-evt-search.index-1  2026-12-08T10:00:00.000Z  events.deliver after 8 attempts: ' +
        'index unavailable\n  {"subscriber":"search.index"}',
    ]);
    expect(empty.lines).toEqual(['No dead letters.']);
  });

  it('retries one dead letter or all of them, and fails for an unknown one', async () => {
    const { deps, lines, retried } = world();

    expect(await runEventsCommand(['retry', letter.id], deps)).toBe(0);
    expect(await runEventsCommand(['retry', '--all'], deps)).toBe(0);
    expect(await runEventsCommand(['retry', 'nothing'], deps)).toBe(1);
    expect(retried).toEqual([letter.id, letter.id, 'nothing']);
    expect(lines.at(-1)).toBe('No dead letter nothing.');
  });

  it('publishes lost events again, of a week at most', async () => {
    const { deps, lines } = world();

    expect(await runEventsCommand(['republish', '2'], deps)).toBe(0);
    expect(lines).toEqual(['20 events are published again.']);
    for (const hours of [undefined, '0', '1.5', '169', 'all']) {
      expect(await runEventsCommand(['republish', hours ?? ''], deps)).toBe(2);
    }
  });

  it('discards a dead letter', async () => {
    const { deps, lines } = world();

    expect(await runEventsCommand(['discard', letter.id], deps)).toBe(0);
    expect(await runEventsCommand(['discard', 'nothing'], deps)).toBe(1);
    expect(lines).toEqual([`Discarded ${letter.id}.`, 'No dead letter nothing.']);
  });

  it('explains its usage for anything else', async () => {
    for (const args of [['retry'], ['discard'], ['unknown']]) {
      const { deps, lines } = world();

      expect(await runEventsCommand(args, deps)).toBe(2);
      expect(lines).toEqual([EVENTS_USAGE]);
    }
  });
});
