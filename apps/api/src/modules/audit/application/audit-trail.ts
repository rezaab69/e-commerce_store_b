// A store's audit log, a page at a time (P7.5.5; IDN-008), newest first: for the Admin API and for
// the export of the bulk module, in the open unit of work.
import type { Uuid } from '@sb/core';

type AuditActorType = 'user' | 'staff' | 'app' | 'system' | 'anonymous';

export interface AuditRecord {
  readonly id: Uuid;
  readonly occurredAt: Date;
  readonly actorType: AuditActorType;
  readonly actorId: Uuid | null;
  readonly action: string;
  readonly resourceId: Uuid | null;
  readonly summary: Readonly<Record<string, unknown>>;
  readonly ip: string | null;
  readonly userAgent: string | null;
}

export interface AuditFilter {
  readonly actorId?: Uuid | undefined;
  /** The part of the action before the dot. */
  readonly area?: string | undefined;
  readonly occurredFrom?: Date | undefined;
  readonly occurredBefore?: Date | undefined;
}

export interface AuditPosition {
  readonly at: Date;
  readonly id: Uuid;
}

export interface AuditLogReader {
  list(
    filter: AuditFilter,
    after: AuditPosition | null,
    limit: number,
  ): Promise<readonly AuditRecord[]>;
}

export interface AuditPerson {
  readonly name: string;
  readonly email: string;
}

/** Who acted, as they are called now: a person, or an API token, which has no address. */
interface AuditName {
  readonly name: string;
  readonly email: string | null;
}

/** An entry as a merchant reads it. */
export interface AuditView extends AuditRecord {
  readonly person: AuditName | null;
}

/** Notes of the platform's people about their own work. */
const PLATFORM_NOTES: ReadonlySet<string> = new Set(['operator', 'reason']);

const isPlatform = ({ actorType }: AuditRecord): boolean =>
  actorType === 'staff' || actorType === 'system';

function shown(entry: AuditRecord): AuditRecord {
  if (!isPlatform(entry)) return entry;
  return {
    ...entry,
    actorId: null,
    ip: null,
    userAgent: null,
    summary: Object.fromEntries(
      Object.entries(entry.summary).filter(([key]) => !PLATFORM_NOTES.has(key)),
    ),
  };
}

function nameOf(
  { actorId, actorType }: AuditRecord,
  people: ReadonlyMap<Uuid, AuditPerson>,
  apiTokens: ReadonlyMap<Uuid, string>,
): AuditName | null {
  if (actorId === null) return null;
  if (actorType !== 'app') return people.get(actorId) ?? null;
  const name = apiTokens.get(actorId);
  return name === undefined ? null : { name, email: null };
}

export class AuditTrail {
  readonly #log: () => AuditLogReader;
  readonly #people: (ids: readonly Uuid[]) => Promise<ReadonlyMap<Uuid, AuditPerson>>;
  readonly #apiTokens: (ids: readonly Uuid[]) => Promise<ReadonlyMap<Uuid, string>>;

  constructor(
    log: () => AuditLogReader,
    people: (ids: readonly Uuid[]) => Promise<ReadonlyMap<Uuid, AuditPerson>>,
    apiTokens: (ids: readonly Uuid[]) => Promise<ReadonlyMap<Uuid, string>>,
  ) {
    this.#log = log;
    this.#people = people;
    this.#apiTokens = apiTokens;
  }

  async page(
    filter: AuditFilter,
    after: AuditPosition | null,
    limit: number,
  ): Promise<readonly AuditView[]> {
    const entries = (await this.#log().list(filter, after, limit)).map(shown);
    const actors = (type: AuditActorType): readonly Uuid[] => [
      ...new Set(
        entries.flatMap(({ actorType, actorId }) =>
          actorType === type && actorId !== null ? [actorId] : [],
        ),
      ),
    ];
    const people = await this.#people(actors('user'));
    const apiTokens = await this.#apiTokens(actors('app'));
    return entries.map((entry) => ({ ...entry, person: nameOf(entry, people, apiTokens) }));
  }
}
