// What a store holds about one customer, wherever it is (P7.6.1; CUS-006, security §10): a copy for
// the customer, and its erasure. The data belongs to modules that customers cannot import: each
// registers its part when the application starts, as with `UsageMeters`. Everything runs in the
// store's open unit of work, so an erasure happens whole or not at all.
import { PERSONAL_DATA_SECTION_VALUES } from '@sb/contracts';
import {
  type AppError,
  appError,
  err,
  invariant,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import type { CustomerDependencies } from './ports.ts';

/** Every one of them has to be registered. */
export type PersonalDataSection = (typeof PERSONAL_DATA_SECTION_VALUES)[number];

/** Whose data it is. A person also bought and wrote before the store had an account of theirs. */
export interface DataSubject {
  readonly customerId: Uuid;
  readonly email: string;
  /** Of the customer, or placed with their email. */
  readonly orderIds: readonly Uuid[];
}

export type ErasureObstacle = 'open_orders' | 'payment_in_progress';

export interface PersonalDataHolder {
  /** Records as the customer reads them, without the identifiers of the platform. */
  read(subject: DataSubject): Promise<readonly Record<string, unknown>[]>;
  erase(subject: DataSubject): Promise<void>;
  /** Why nothing can be erased yet; `null` when it can. */
  obstacle?(subject: DataSubject): Promise<ErasureObstacle | null>;
}

export class PersonalData {
  readonly #holders = new Map<PersonalDataSection, PersonalDataHolder>();
  #ordersOf: ((subject: Omit<DataSubject, 'orderIds'>) => Promise<readonly Uuid[]>) | undefined;

  register(section: PersonalDataSection, holder: PersonalDataHolder): void {
    invariant(!this.#holders.has(section), `Two holders of personal data are named ${section}`);
    this.#holders.set(section, holder);
  }

  /** How the orders of a customer are found, which the other holders are told. */
  findOrdersWith(find: (subject: Omit<DataSubject, 'orderIds'>) => Promise<readonly Uuid[]>): void {
    invariant(this.#ordersOf === undefined, 'The orders of a customer are found in one way');
    this.#ordersOf = find;
  }

  async subject(customerId: Uuid, email: string): Promise<DataSubject> {
    invariant(this.#ordersOf !== undefined, 'No module finds the orders of a customer');
    return { customerId, email, orderIds: await this.#ordersOf({ customerId, email }) };
  }

  /** Every holder, in the order of the sections. */
  holders(): readonly (readonly [PersonalDataSection, PersonalDataHolder])[] {
    return PERSONAL_DATA_SECTION_VALUES.map((section) => {
      const holder = this.#holders.get(section);
      invariant(holder !== undefined, `No module registered the personal data of ${section}`);
      return [section, holder] as const;
    });
  }
}

export interface PersonalDataCopy {
  readonly email: string;
  readonly exportedAt: Date;
  readonly sections: readonly {
    readonly section: PersonalDataSection;
    readonly records: readonly Record<string, unknown>[];
  }[];
}

const OBSTACLES: Readonly<Record<ErasureObstacle, AppError>> = {
  open_orders: appError(
    'conflict',
    'The customer has an order that is not finished. Send, refund or cancel it first.',
    { meta: { reason: 'open_orders' } },
  ),
  payment_in_progress: appError(
    'conflict',
    'The customer is paying at this moment. Try again in a few minutes.',
    { meta: { reason: 'payment_in_progress' } },
  ),
};

interface PersonalDataDependencies extends Pick<
  CustomerDependencies,
  'clock' | 'customers' | 'events'
> {
  /** Waits for the work that is copying personal data, and keeps more of it from starting. */
  readonly holdCopies: () => Promise<void>;
  /** Empties what the platform kept to answer retries with. */
  readonly forgetResponses: (email: string) => Promise<void>;
}

export class PersonalDataUseCases {
  readonly #deps: PersonalDataDependencies;
  readonly #data: PersonalData;

  constructor(deps: PersonalDataDependencies, data: PersonalData) {
    this.#deps = deps;
    this.#data = data;
  }

  async #subject(id: Uuid, lock: boolean): Promise<Result<DataSubject, AppError>> {
    const customer = await this.#deps.customers().find(id, { lock });
    if (customer === null) return err(notFoundError('Customer'));
    invariant(customer.email !== null, 'An erased customer is never found');
    return ok(await this.#data.subject(id, customer.email));
  }

  async copy(id: Uuid): Promise<Result<PersonalDataCopy, AppError>> {
    const subject = await this.#subject(id, false);
    if (!subject.ok) return subject;
    const sections = [];
    // One after the other: a unit of work is one connection, which runs one query at a time.
    for (const [section, holder] of this.#data.holders()) {
      sections.push({ section, records: await holder.read(subject.value) });
    }
    return ok({ email: subject.value.email, exportedAt: this.#deps.clock.now(), sections });
  }

  /** Cannot be undone: afterwards the store does not know who the customer was. */
  async erase(id: Uuid): Promise<Result<null, AppError>> {
    await this.#deps.holdCopies();
    // Locked: a sign-in, an order or a change of the customer waits, and then finds nobody.
    const subject = await this.#subject(id, true);
    if (!subject.ok) return subject;
    const holders = this.#data.holders();
    for (const [, holder] of holders) {
      const obstacle = (await holder.obstacle?.(subject.value)) ?? null;
      if (obstacle !== null) return err(OBSTACLES[obstacle]);
    }
    for (const [, holder] of holders) await holder.erase(subject.value);
    await this.#deps.forgetResponses(subject.value.email);
    await this.#deps.events.record('updated', id, 'context', this.#deps.clock.now());
    return ok(null);
  }
}
