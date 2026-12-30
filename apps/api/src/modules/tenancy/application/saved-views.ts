// Saved views of the admin's lists (P8.7.5). They are the team's, not a person's: a view is seen by
// whoever may see its list. The person who saved it may delete it, and so may somebody who may
// manage the store, so that nobody's view outlives them by accident.
import { type Permission, SAVED_VIEWS_MAX, type SavedView } from '@sb/contracts';
import {
  type AppError,
  appError,
  type Clock,
  err,
  type IdGenerator,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';
import type { z } from 'zod';

export type ViewedList = z.output<typeof SavedView>['list'];

export interface SavedViewRecord {
  readonly id: Uuid;
  readonly list: ViewedList;
  readonly name: string;
  readonly query: Readonly<Record<string, string>>;
  readonly createdBy: Uuid | null;
  readonly createdAt: Date;
}

export interface SavedViewRepository {
  /** By name. */
  list(list: ViewedList): Promise<readonly SavedViewRecord[]>;
  find(id: Uuid): Promise<SavedViewRecord | null>;
  /** Adds one view at a time to each store, so that the limit holds. */
  lock(): Promise<void>;
  insert(view: SavedViewRecord): Promise<void>;
  remove(id: Uuid): Promise<void>;
}

export interface SavedViewDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly views: () => SavedViewRepository;
}

export interface ViewActor {
  readonly userId: Uuid | null;
  may(permission: Permission): boolean;
}

export type SavedViewOf = SavedViewRecord & { readonly deletable: boolean };

const READS: Readonly<Record<ViewedList, Permission>> = Object.freeze({
  products: 'products:read',
  orders: 'orders:read',
  customers: 'customers:read',
});

const NOT_FOUND = notFoundError('Saved view');

function forbidden(permission: Permission): AppError {
  return appError('forbidden', 'Your role in this store does not allow this.', {
    meta: { permission },
  });
}

const mayDelete = ({ createdBy }: SavedViewRecord, actor: ViewActor): boolean =>
  (createdBy !== null && createdBy === actor.userId) || actor.may('store:manage');

export class SavedViews {
  readonly #deps: SavedViewDependencies;

  constructor(deps: SavedViewDependencies) {
    this.#deps = deps;
  }

  async list(
    actor: ViewActor,
    list: ViewedList,
  ): Promise<Result<readonly SavedViewOf[], AppError>> {
    if (!actor.may(READS[list])) return err(forbidden(READS[list]));
    const views = await this.#deps.views().list(list);
    return ok(views.map((view) => ({ ...view, deletable: mayDelete(view, actor) })));
  }

  async save(
    actor: ViewActor,
    { list, name, query }: Pick<SavedViewRecord, 'list' | 'name' | 'query'>,
  ): Promise<Result<SavedViewOf, AppError>> {
    if (!actor.may(READS[list])) return err(forbidden(READS[list]));
    const views = this.#deps.views();
    await views.lock();
    const known = await views.list(list);
    if (known.some((view) => view.name.toLowerCase() === name.toLowerCase())) {
      return err(
        appError('conflict', 'This list has a view with this name.', {
          meta: { reason: 'name_taken' },
        }),
      );
    }
    if (known.length >= SAVED_VIEWS_MAX) {
      return err(
        appError('conflict', 'This list has too many views. Delete one first.', {
          meta: { reason: 'saved_view_limit' },
        }),
      );
    }
    const view: SavedViewRecord = {
      id: this.#deps.ids.next(),
      list,
      name,
      query,
      createdBy: actor.userId,
      createdAt: this.#deps.clock.now(),
    };
    await views.insert(view);
    return ok({ ...view, deletable: mayDelete(view, actor) });
  }

  async delete(actor: ViewActor, id: Uuid): Promise<Result<SavedViewRecord, AppError>> {
    const view = await this.#deps.views().find(id);
    if (view === null || !actor.may(READS[view.list])) return err(NOT_FOUND);
    if (!mayDelete(view, actor)) return err(forbidden('store:manage'));
    await this.#deps.views().remove(id);
    return ok(view);
  }
}
