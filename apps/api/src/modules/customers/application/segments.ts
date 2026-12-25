// A store's segments (P6.1.2; CUS-004), in the caller's open unit of work. A segment's count is made
// when it is saved, and again by the worker every hour: conditions on days change by themselves.
import {
  type AppError,
  appError,
  err,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { type Segment, type SegmentFilter, SEGMENTS_MAX } from '../domain/segment.ts';
import type { CustomerDependencies, SegmentListQuery } from './ports.ts';

const SEGMENT_NOT_FOUND = notFoundError('Segment');
const NAME_TAKEN = appError('conflict', 'This store already has a segment with this name.', {
  issues: [{ path: 'name', code: 'taken', message: 'Another segment has this name.' }],
});
const IN_USE = appError('conflict', 'A discount is limited to this segment.', {
  meta: { reason: 'in_use' },
});

export type SegmentInput = SegmentFilter & { readonly name: string };

export type SegmentUpdate =
  | { readonly kind: 'updated'; readonly segment: Segment }
  | { readonly kind: 'conflict'; readonly current: Segment };

export type SegmentDependencies = Pick<CustomerDependencies, 'clock' | 'ids' | 'segments'>;

export class SegmentUseCases {
  readonly #deps: SegmentDependencies;

  constructor(deps: SegmentDependencies) {
    this.#deps = deps;
  }

  list(query: SegmentListQuery): Promise<readonly Segment[]> {
    return this.#deps.segments().list(query);
  }

  async get(id: Uuid): Promise<Result<Segment, AppError>> {
    const segment = await this.#deps.segments().find(id, { lock: false });
    return segment === null ? err(SEGMENT_NOT_FOUND) : ok(segment);
  }

  /** How many customers the conditions match now. */
  count(filter: SegmentFilter): Promise<number> {
    return this.#deps.segments().count(filter, this.#deps.clock.now());
  }

  async create(input: SegmentInput): Promise<Result<Segment, AppError>> {
    const segments = this.#deps.segments();
    if ((await segments.size()) >= SEGMENTS_MAX) {
      return err(
        validationError([
          {
            path: '',
            code: 'too_many',
            message: `A store keeps at most ${String(SEGMENTS_MAX)} segments.`,
          },
        ]),
      );
    }
    const now = this.#deps.clock.now();
    const segment: Segment = {
      ...input,
      id: this.#deps.ids.next(),
      customersCount: await segments.count(input, now),
      countedAt: now,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    return (await segments.insert(segment)) ? ok(segment) : err(NAME_TAKEN);
  }

  async update(
    id: Uuid,
    expectedVersion: number,
    changes: Partial<SegmentInput>,
  ): Promise<Result<SegmentUpdate, AppError>> {
    const segments = this.#deps.segments();
    const current = await segments.find(id, { lock: true });
    if (current === null) return err(SEGMENT_NOT_FOUND);
    if (current.version !== expectedVersion) return ok({ kind: 'conflict', current });
    const now = this.#deps.clock.now();
    const changed = { ...current, ...changes };
    const segment: Segment = {
      ...changed,
      customersCount: await segments.count(changed, now),
      countedAt: now,
      version: current.version + 1,
      updatedAt: now,
    };
    return (await segments.update(segment)) ? ok({ kind: 'updated', segment }) : err(NAME_TAKEN);
  }

  async delete(id: Uuid): Promise<Result<null, AppError>> {
    const segments = this.#deps.segments();
    if ((await segments.find(id, { lock: true })) === null) return err(SEGMENT_NOT_FOUND);
    return (await segments.delete(id)) ? ok(null) : err(IN_USE);
  }

  /** The worker's: counts every segment again; answers how many there are. */
  async recount(): Promise<number> {
    const segments = this.#deps.segments();
    const now = this.#deps.clock.now();
    const all = await segments.all();
    for (const segment of all) {
      await segments.setCount(segment.id, await segments.count(segment, now), now);
    }
    return all.length;
  }
}

/** For other modules: which segments a customer is in, in their open unit of work. */
export class CustomerSegments {
  readonly #deps: SegmentDependencies;

  constructor(deps: SegmentDependencies) {
    this.#deps = deps;
  }

  /** Those of `ids` that the store has. */
  async existing(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>> {
    return new Set((await this.#deps.segments().byIds(ids)).map(({ id }) => id));
  }

  async names(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>> {
    return new Map((await this.#deps.segments().byIds(ids)).map(({ id, name }) => [id, name]));
  }

  /** Those of `among` that the customer is in now. */
  async of(customerId: Uuid, among: readonly Uuid[]): Promise<ReadonlySet<Uuid>> {
    const segments = this.#deps.segments();
    const now = this.#deps.clock.now();
    const found = new Set<Uuid>();
    for (const segment of await segments.byIds(among)) {
      if (await segments.includes(segment, customerId, now)) found.add(segment.id);
    }
    return found;
  }
}
