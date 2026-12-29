// Adapters of the apps' ports: secrets, sealed for their row, and events into the outbox.
import { randomBytes } from 'node:crypto';

import { appExtensionsChanged, appInstalled, appUninstalled } from '@sb/contracts';
import { type Clock, encodeTypeId, ID_PREFIXES, invariant } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { SecretBox } from '../../../runtime/security/key-management.ts';
import { appSecretContext } from '../../../runtime/security/sealed-contexts.ts';
import { RandomSecretTokens } from '../../../runtime/security/secret-tokens.ts';
import { recordedActor } from '../../../runtime/tenant/store-context.ts';
import type { AppDependencies, AppSecrets } from '../application/app-ports.ts';

const hashes = new RandomSecretTokens();

/** 256 random bits behind a prefix that scanners of repositories can look for. */
export const programSecrets = {
  create(prefix: string): { token: string; hash: string } {
    const token = `${prefix}${randomBytes(32).toString('base64url')}`;
    return { token, hash: hashes.hash(token) };
  },
  hash: (token: string): string => hashes.hash(token),
};

export function appSecrets(box: Pick<SecretBox, 'seal' | 'open'>): AppSecrets {
  return {
    ...programSecrets,
    seal: (appId, secret) => box.seal(secret, appSecretContext(appId)),
    open: (appId, sealed) => box.open(sealed, appSecretContext(appId)),
  };
}

export function appEvents(units: UnitOfWork, clock: Clock): AppDependencies['announce'] {
  return async (type, { activeExtensions, appId, id, permissions }) => {
    const transaction = units.controlTransaction();
    invariant(transaction !== undefined, 'Apps come and go in a unit of work');
    const { actor, storeId } = units.context;
    const event = {
      aggregateId: id,
      storeId,
      actor: recordedActor(actor),
      occurredAt: clock.now(),
    };
    const data = {
      appId: encodeTypeId(ID_PREFIXES.app, appId),
      installationId: encodeTypeId(ID_PREFIXES.appInstallation, id),
    };
    switch (type) {
      case 'app.installed':
        return recordEvent(transaction, appInstalled, {
          ...event,
          data: { ...data, permissions: [...permissions] },
        });
      case 'app.extensions_changed':
        return recordEvent(transaction, appExtensionsChanged, {
          ...event,
          data: { ...data, active: [...activeExtensions] },
        });
      case 'app.uninstalled':
        return recordEvent(transaction, appUninstalled, { ...event, data });
    }
  };
}
