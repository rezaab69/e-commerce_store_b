// `theme.published` into the outbox of the current unit of work, and the plan's number of themes.
import { themePublished } from '@sb/contracts';
import {
  type AppError,
  encodeTypeId,
  ID_PREFIXES,
  invariant,
  type Result,
  type Uuid,
} from '@sb/core';

import type { EntitlementsService } from '../../billing/index.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { PublishedEvent, ThemeEvents, ThemeLimits } from '../application/ports.ts';

export class OutboxThemeEvents implements ThemeEvents {
  readonly #units: UnitOfWork;

  constructor(units: UnitOfWork) {
    this.#units = units;
  }

  async published({ instance, previous, occurredAt }: PublishedEvent): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Theme events are recorded in a unit of work');
    const { context } = this.#units;
    await recordEvent(transaction, themePublished, {
      aggregateId: instance.id,
      storeId: context.storeId,
      actor:
        context.actor.kind === 'user'
          ? { type: 'user', id: context.actor.userId }
          : { type: 'system', id: null },
      occurredAt,
      data: {
        themeInstanceId: encodeTypeId(ID_PREFIXES.themeInstance, instance.id),
        themeId: encodeTypeId(ID_PREFIXES.theme, instance.themeId),
        major: instance.major,
        previousThemeInstanceId:
          previous === null ? null : encodeTypeId(ID_PREFIXES.themeInstance, previous),
      },
    });
  }
}

export class EntitlementThemeLimits implements ThemeLimits {
  readonly #entitlements: EntitlementsService;

  constructor(entitlements: EntitlementsService) {
    this.#entitlements = entitlements;
  }

  allowsMore(storeId: Uuid, instances: number, adding: number): Promise<Result<void, AppError>> {
    return this.#entitlements.assertWithinLimit(storeId, 'themes.max_instances', instances, adding);
  }
}
