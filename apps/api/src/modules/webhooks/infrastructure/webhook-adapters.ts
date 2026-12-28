// Adapters of the webhooks module's ports: requests through the hardened outbound fetcher (security
// §6.5), secrets sealed for their row, and the event of a webhook that was switched off.
import { randomBytes } from 'node:crypto';

import { WEBHOOK_TIMEOUT_SECONDS, webhookDisabled } from '@sb/contracts';
import { type Clock, encodeTypeId, ID_PREFIXES, invariant } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { SecretBox } from '../../../runtime/security/key-management.ts';
import {
  type OutboundFetcher,
  type OutboundRefusal,
  OutboundRefused,
} from '../../../runtime/security/outbound-fetcher.ts';
import { webhookSecretContext } from '../../../runtime/security/sealed-contexts.ts';
import { recordedActor } from '../../../runtime/tenant/store-context.ts';
import type {
  ManagingDependencies,
  SecretVault,
  SendingDependencies,
} from '../application/ports.ts';

export const createSecret = (): string => `whsec_${randomBytes(32).toString('base64url')}`;

export function allowedUrl(
  fetcher: Pick<OutboundFetcher, 'checkUrl'>,
): ManagingDependencies['isAllowedUrl'] {
  return (url) => {
    try {
      fetcher.checkUrl(url);
      return true;
    } catch (error) {
      if (error instanceof OutboundRefused) return false;
      throw error;
    }
  };
}

/** What the log says of each refusal: `refused` for an address that is none for a delivery. */
const FAILURES: Partial<Record<OutboundRefusal, 'timeout' | 'unresolved' | 'network'>> = {
  timeout: 'timeout',
  unresolved: 'unresolved',
  network: 'network',
};

export function outboundSender(
  fetcher: Pick<OutboundFetcher, 'post'>,
): SendingDependencies['send'] {
  return async (url, body, headers) => {
    try {
      const timeoutMs = WEBHOOK_TIMEOUT_SECONDS * 1_000;
      return { status: await fetcher.post(url, { body, headers, timeoutMs }) };
    } catch (error) {
      if (error instanceof OutboundRefused) return { failure: FAILURES[error.reason] ?? 'refused' };
      throw error;
    }
  };
}

export function secretVault(
  box: Pick<SecretBox, 'seal' | 'open'>,
  units: Pick<UnitOfWork, 'context'>,
): SecretVault {
  return {
    seal: (webhookId, secret) =>
      box.seal(secret, webhookSecretContext(units.context.storeId, webhookId)),
    open: (storeId, webhookId, sealed) =>
      box.open(sealed, webhookSecretContext(storeId, webhookId)),
  };
}

/** `webhook.disabled` into the outbox of the open unit of work. */
export function recordGivenUp(units: UnitOfWork, clock: Clock): SendingDependencies['gaveUp'] {
  return async ({ id, name, failingSince, url }) => {
    const transaction = units.controlTransaction();
    invariant(
      transaction !== undefined && failingSince !== null,
      'A webhook is given up in a unit of work, after it failed',
    );
    const { storeId, actor } = units.context;
    await recordEvent(transaction, webhookDisabled, {
      aggregateId: id,
      storeId,
      actor: recordedActor(actor),
      occurredAt: clock.now(),
      data: {
        webhookId: encodeTypeId(ID_PREFIXES.webhook, id),
        name,
        host: new URL(url).host,
        failingSince: failingSince.toISOString(),
      },
    });
  };
}
