// The apps an organization makes (P8.3.1, P8.3.2; ADR-027): registered, changed and deleted by its
// owners and admins, whom the controller has admitted.
import {
  type ApiTokenPermission,
  type AppExtension,
  APPS_MAX,
  PERMISSIONS,
  topicsWithin,
} from '@sb/contracts';
import { appError, err, notFoundError, ok, type Uuid, validationError } from '@sb/core';

import type { AppDependencies, AppRecord } from './app-ports.ts';
import type { Outcome } from './ports.ts';

const HOUR_MS = 60 * 60 * 1_000;

export const APP_NOT_FOUND = notFoundError('App');

const TOO_MANY = appError(
  'conflict',
  `An organization has at most ${String(APPS_MAX)} apps. Delete one first.`,
);

export const NOT_A_PARTNER = appError(
  'forbidden',
  'Apps for more than one store are for partners. Fill in the partner profile first.',
  { meta: { reason: 'not_a_partner' } },
);

const LISTED_NAME = appError(
  'conflict',
  'An app keeps its name in the marketplace and under review. Take the listing back first.',
  { meta: { reason: 'app_listed' } },
);

const NOT_OUR_STORE = validationError([
  { path: 'storeId', code: 'not_found', message: 'Choose a store of the organization.' },
]);

export interface AppDefinition {
  readonly name: string;
  readonly permissions: readonly ApiTokenPermission[];
  readonly redirectUrls: readonly string[];
  readonly embedUrl: string | null;
  readonly events: { readonly url: string; readonly topics: readonly string[] } | null;
  readonly extensions: readonly AppExtension[];
}

export type AppChanges = { readonly [K in keyof AppDefinition]?: AppDefinition[K] | undefined };

export interface AppManager {
  readonly userId: Uuid;
  readonly organizationId: Uuid;
}

export interface AppWithSecret {
  readonly app: AppRecord;
  readonly clientSecret: string;
}

/** In the catalog's order and without repeats. */
export const inCatalogOrder = (
  permissions: readonly ApiTokenPermission[],
): readonly ApiTokenPermission[] =>
  PERMISSIONS.filter((permission): permission is ApiTokenPermission =>
    permissions.some((given) => given === permission),
  );

/** The app hears only of what it may read. */
function definitionOf(definition: AppDefinition): AppDefinition {
  const permissions = inCatalogOrder(definition.permissions);
  return {
    name: definition.name,
    permissions,
    redirectUrls: [...new Set(definition.redirectUrls)],
    embedUrl: definition.embedUrl,
    events: definition.events && {
      url: definition.events.url,
      topics: topicsWithin(definition.events.topics, permissions),
    },
    extensions: definition.extensions,
  };
}

function eventIssue({ events, permissions }: AppDefinition) {
  const heard = topicsWithin(events?.topics ?? [], permissions);
  const refused = (events?.topics ?? []).find((topic) => !heard.includes(topic));
  return refused === undefined
    ? null
    : validationError([
        {
          path: 'events.topics',
          code: 'missing_permission',
          message: `${refused} needs a permission the app does not ask for.`,
        },
      ]);
}

export class OrganizationApps {
  readonly #deps: Pick<
    AppDependencies,
    'clock' | 'ids' | 'registry' | 'secrets' | 'organizationOf'
  > & { readonly isPartner: (organizationId: Uuid) => Promise<boolean> };

  constructor(
    deps: Pick<AppDependencies, 'clock' | 'ids' | 'registry' | 'secrets' | 'organizationOf'> & {
      readonly isPartner: (organizationId: Uuid) => Promise<boolean>;
    },
  ) {
    this.#deps = deps;
  }

  list(organizationId: Uuid): Promise<readonly AppRecord[]> {
    return this.#deps.registry.transaction(({ apps }) => apps.listOf(organizationId));
  }

  async create(
    { userId, organizationId }: AppManager,
    { storeId, ...given }: AppDefinition & { readonly storeId: Uuid | null },
  ): Outcome<AppWithSecret> {
    const { clock, ids, registry, secrets } = this.#deps;
    const issue = eventIssue(given);
    if (issue !== null) return err(issue);
    if (storeId === null) {
      if (!(await this.#deps.isPartner(organizationId))) return err(NOT_A_PARTNER);
    } else if ((await this.#deps.organizationOf(storeId)) !== organizationId) {
      return err(NOT_OUR_STORE);
    }
    const now = clock.now();
    const id = ids.next();
    const { token: clientSecret } = secrets.create('sbs_');
    const app: AppRecord = {
      ...definitionOf(given),
      id,
      organizationId,
      kind: storeId === null ? 'partner' : 'custom',
      storeId,
      secret: await secrets.seal(id, clientSecret),
      secretHint: clientSecret.slice(-4),
      previousSecret: null,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    };
    return registry.transaction(async ({ apps, audit }) => {
      await apps.lock(organizationId);
      if ((await apps.listOf(organizationId)).length >= APPS_MAX) return err(TOO_MANY);
      await apps.insert(app);
      await audit({
        action: 'app.created',
        userId,
        organizationId,
        appId: id,
        summary: { name: app.name, permissions: app.permissions },
        occurredAt: now,
      });
      return ok({ app, clientSecret });
    });
  }

  /** What a store agreed to stays the most the app may do there, whatever it asks for now. */
  update(manager: AppManager, appId: Uuid, changes: AppChanges): Outcome<AppRecord> {
    return this.#change(manager, appId, 'app.updated', async (app, now) => {
      const definition: AppDefinition = {
        name: changes.name ?? app.name,
        permissions: changes.permissions ?? app.permissions,
        redirectUrls: changes.redirectUrls ?? app.redirectUrls,
        embedUrl: changes.embedUrl === undefined ? app.embedUrl : changes.embedUrl,
        events: changes.events === undefined ? app.events : changes.events,
        extensions: changes.extensions ?? app.extensions,
      };
      // Topics somebody asks for now are checked; those from before follow the permissions.
      const issue = changes.events === undefined ? null : eventIssue(definition);
      if (issue !== null) return err(issue);
      return Promise.resolve(ok({ ...app, ...definitionOf(definition), updatedAt: now }));
    });
  }

  async rotateSecret(
    manager: AppManager,
    appId: Uuid,
    overlapHours: number,
  ): Outcome<AppWithSecret> {
    const { secrets } = this.#deps;
    const { token: clientSecret } = secrets.create('sbs_');
    const sealed = await secrets.seal(appId, clientSecret);
    const rotated = await this.#change(manager, appId, 'app.secret_rotated', (app, now) =>
      Promise.resolve(
        ok({
          ...app,
          secret: sealed,
          secretHint: clientSecret.slice(-4),
          previousSecret:
            overlapHours === 0
              ? null
              : { ...app.secret, until: new Date(now.getTime() + overlapHours * HOUR_MS) },
          updatedAt: now,
        }),
      ),
    );
    return rotated.ok ? ok({ app: rotated.value, clientSecret }) : rotated;
  }

  delete({ userId, organizationId }: AppManager, appId: Uuid): Outcome<void> {
    const now = this.#deps.clock.now();
    return this.#deps.registry.transaction(async ({ apps, audit, listings }) => {
      await apps.lock(organizationId);
      const app = await apps.find(appId);
      if (app?.organizationId !== organizationId) return err(APP_NOT_FOUND);
      await listings.withdraw(appId, now);
      await apps.delete(appId, now);
      await audit({
        action: 'app.deleted',
        userId,
        organizationId,
        appId,
        summary: { name: app.name },
        occurredAt: now,
      });
      return ok(undefined);
    });
  }

  #change(
    { userId, organizationId }: AppManager,
    appId: Uuid,
    action: 'app.updated' | 'app.secret_rotated',
    change: (app: AppRecord, now: Date) => Outcome<AppRecord>,
  ): Outcome<AppRecord> {
    const now = this.#deps.clock.now();
    return this.#deps.registry.transaction(async ({ apps, audit, listings }) => {
      await apps.lock(organizationId);
      const app = await apps.find(appId);
      if (app?.organizationId !== organizationId) return err(APP_NOT_FOUND);
      const changed = await change(app, now);
      if (!changed.ok) return changed;
      if (changed.value.name !== app.name && (await listings.holdsName(appId))) {
        return err(LISTED_NAME);
      }
      await apps.update(changed.value);
      await audit({
        action,
        userId,
        organizationId,
        appId,
        summary: { name: changed.value.name, permissions: changed.value.permissions },
        occurredAt: now,
      });
      return changed;
    });
  }
}
