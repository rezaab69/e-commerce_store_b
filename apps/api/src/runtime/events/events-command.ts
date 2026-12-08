// `pnpm events`: what operators look at when events lag or consumers fail (system architecture
// §10.3). It shows the outbox and the queues, lists the dead letters, and retries or discards them.
import type { RuntimeDatabase } from '@sb/db';
import { sql } from 'drizzle-orm';

import type { DeadLetter } from '../queue/dead-letters.ts';

export interface OutboxStatus {
  readonly unpublished: number;
  /** Claimed by a relay whose lease has not run out. */
  readonly claimed: number;
  /** How long the oldest unpublished event has waited, in seconds; 0 when none waits. */
  readonly oldestSeconds: number;
}

export async function outboxStatus(db: RuntimeDatabase, now: Date): Promise<OutboxStatus> {
  const { rows } = await db.execute<{
    unpublished: string;
    claimed: string;
    oldest: Date | string | null;
  }>(sql`
    SELECT count(*) AS unpublished,
           count(*) FILTER (WHERE claimed_until > ${now}) AS claimed,
           min(occurred_at) AS oldest
      FROM platform.outbox_events
     WHERE published_at IS NULL`);
  const [row] = rows;
  const oldest = row?.oldest === null || row?.oldest === undefined ? null : new Date(row.oldest);
  return {
    unpublished: Number(row?.unpublished ?? 0),
    claimed: Number(row?.claimed ?? 0),
    oldestSeconds:
      oldest === null ? 0 : Math.max(0, Math.round((now.getTime() - oldest.getTime()) / 1_000)),
  };
}

export interface EventsCommandDependencies {
  readonly outbox: () => Promise<OutboxStatus>;
  readonly queueCounts: () => Promise<Readonly<Record<string, Readonly<Record<string, number>>>>>;
  readonly deadLetters: {
    list(): Promise<readonly (DeadLetter & { readonly id: string })[]>;
    retry(id: string): Promise<boolean>;
    discard(id: string): Promise<boolean>;
  };
  readonly print: (line: string) => void;
}

export const EVENTS_USAGE = `Usage: pnpm events <command>
  status              the outbox, and the jobs of the events and dead-letter queues
  dead-letters        every dead letter, oldest first
  retry <id> | --all  runs a dead letter's job again, and removes the dead letter
  discard <id>        removes a dead letter whose job needs no retry`;

/** Runs one command; returns the process's exit code. */
export async function runEventsCommand(
  args: readonly string[],
  deps: EventsCommandDependencies,
): Promise<number> {
  const [command, argument] = args;
  const { print, deadLetters } = deps;
  switch (command) {
    case undefined:
    case 'status': {
      const outbox = await deps.outbox();
      print(
        `outbox: ${String(outbox.unpublished)} unpublished (${String(outbox.claimed)} claimed), ` +
          `oldest ${String(outbox.oldestSeconds)} s`,
      );
      for (const [queue, counts] of Object.entries(await deps.queueCounts())) {
        const parts = Object.entries(counts).map(([state, count]) => `${state} ${String(count)}`);
        print(`${queue}: ${parts.join(', ')}`);
      }
      return 0;
    }
    case 'dead-letters': {
      const letters = await deadLetters.list();
      if (letters.length === 0) print('No dead letters.');
      for (const letter of letters) {
        print(
          `${letter.id}  ${letter.failedAt}  ${letter.name} after ${String(letter.attemptsMade)} ` +
            `attempts: ${letter.reason}\n  ${JSON.stringify(letter.data)}`,
        );
      }
      return 0;
    }
    case 'retry': {
      if (argument === undefined) break;
      const ids =
        argument === '--all' ? (await deadLetters.list()).map(({ id }) => id) : [argument];
      let missing = 0;
      for (const id of ids) {
        if (await deadLetters.retry(id)) print(`Retried ${id}.`);
        else {
          print(`No dead letter ${id}.`);
          missing += 1;
        }
      }
      return missing === 0 ? 0 : 1;
    }
    case 'discard': {
      if (argument === undefined) break;
      const found = await deadLetters.discard(argument);
      print(found ? `Discarded ${argument}.` : `No dead letter ${argument}.`);
      return found ? 0 : 1;
    }
    default:
      break;
  }
  print(EVENTS_USAGE);
  return 2;
}
