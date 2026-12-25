// How pages, blogs and articles are created, changed and deleted (CNT-002, CNT-003): each a versioned
// resource with a handle of its own. A handle the merchant gives that is taken answers 409; one made
// from the title gets a number. What follows a change, its event and the redirect of an old address,
// is the caller's (`onChange`), in the same unit of work.
import {
  type AppError,
  appError,
  type Clock,
  handleFromTitle,
  type IdGenerator,
  nextFreeHandle,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

export interface DocumentState {
  readonly title: string;
  readonly handle: string;
}

export type DocumentRecord<S extends DocumentState> = S & {
  readonly id: Uuid;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
};

export interface DocumentRepository<S extends DocumentState> {
  find(id: Uuid): Promise<DocumentRecord<S> | null>;
  /** Handles equal to `base` or starting with `base-`, where `state` has to have one of its own. */
  handlesLike(base: string, state: Omit<S, 'handle'>): Promise<readonly string[]>;
  insert(id: Uuid, state: S, now: Date): Promise<'saved' | 'handle_taken'>;
  replace(
    id: Uuid,
    expectedVersion: number,
    state: S,
    now: Date,
  ): Promise<'saved' | 'version_conflict' | 'handle_taken'>;
  delete(id: Uuid, expectedVersion: number): Promise<boolean>;
}

export type DocumentChange<S extends DocumentState> =
  | { readonly kind: 'changed'; readonly document: DocumentRecord<S> }
  | { readonly kind: 'conflict'; readonly current: DocumentRecord<S> };

export type DocumentDeletion<S extends DocumentState> =
  { readonly kind: 'deleted' } | { readonly kind: 'conflict'; readonly current: DocumentRecord<S> };

export interface DocumentDependencies<S extends DocumentState> {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** What it is called, such as `Page`. */
  readonly name: string;
  /** The handle of a title without words. */
  readonly fallbackHandle: string;
  /** The repository of the open unit's store. */
  readonly repository: () => DocumentRepository<S>;
  readonly onChange: (
    before: DocumentRecord<S> | null,
    after: DocumentRecord<S> | null,
    now: Date,
  ) => Promise<void>;
}

/** How often a generated handle is tried again when another document took it meanwhile. */
const HANDLE_ATTEMPTS = 5;

/** As the contracts' `CONTENT_HANDLE_MAX_LENGTH`. */
const HANDLE_MAX_LENGTH = 255;

export class Documents<S extends DocumentState> {
  readonly #deps: DocumentDependencies<S>;

  constructor(deps: DocumentDependencies<S>) {
    this.#deps = deps;
  }

  get #notFound(): AppError {
    return notFoundError(this.#deps.name);
  }

  #handleTaken(): AppError {
    const message = `Another ${this.#deps.name.toLowerCase()} has this handle.`;
    return appError('conflict', message, { issues: [{ path: 'handle', code: 'taken', message }] });
  }

  async get(id: Uuid): Promise<Result<DocumentRecord<S>, AppError>> {
    const found = await this.#deps.repository().find(id);
    return found === null ? { ok: false, error: this.#notFound } : ok(found);
  }

  /** Without a handle, one is made from the title. */
  async create(
    state: Omit<S, 'handle'> & { readonly title: string },
    handle: string | undefined,
  ): Promise<Result<DocumentRecord<S>, AppError>> {
    const repository = this.#deps.repository();
    const id = this.#deps.ids.next();
    const now = this.#deps.clock.now();
    const rules = { maxLength: HANDLE_MAX_LENGTH, fallback: this.#deps.fallbackHandle };
    for (let attempt = 0; attempt < HANDLE_ATTEMPTS; attempt += 1) {
      let chosen = handle;
      if (chosen === undefined) {
        const base = handleFromTitle(state.title, rules);
        chosen = nextFreeHandle(base, await repository.handlesLike(base, state), rules);
      }
      // Verified boundary: the state is S but for its handle, which is added here.
      const outcome = await repository.insert(id, { ...state, handle: chosen } as S, now);
      if (outcome === 'saved') {
        const created = await this.get(id);
        if (created.ok) await this.#deps.onChange(null, created.value, now);
        return created;
      }
      if (handle !== undefined) break;
    }
    return { ok: false, error: this.#handleTaken() };
  }

  /** At the version the caller read (API design §6.2). */
  async update(
    id: Uuid,
    expectedVersion: number,
    change: (current: DocumentRecord<S>) => Promise<Result<S, AppError>>,
  ): Promise<Result<DocumentChange<S>, AppError>> {
    const repository = this.#deps.repository();
    const current = await repository.find(id);
    if (current === null) return { ok: false, error: this.#notFound };
    if (current.version !== expectedVersion) return ok({ kind: 'conflict', current });
    const next = await change(current);
    if (!next.ok) return next;
    const now = this.#deps.clock.now();
    const outcome = await repository.replace(id, expectedVersion, next.value, now);
    if (outcome === 'handle_taken') return { ok: false, error: this.#handleTaken() };
    const latest = await repository.find(id);
    if (latest === null) return { ok: false, error: this.#notFound };
    if (outcome === 'version_conflict') return ok({ kind: 'conflict', current: latest });
    await this.#deps.onChange(current, latest, now);
    return ok({ kind: 'changed', document: latest });
  }

  async delete(id: Uuid, expectedVersion: number): Promise<Result<DocumentDeletion<S>, AppError>> {
    const repository = this.#deps.repository();
    const current = await repository.find(id);
    if (current === null) return { ok: false, error: this.#notFound };
    if (current.version === expectedVersion && (await repository.delete(id, expectedVersion))) {
      await this.#deps.onChange(current, null, this.#deps.clock.now());
      return ok({ kind: 'deleted' });
    }
    const latest = current.version === expectedVersion ? await repository.find(id) : current;
    return latest === null
      ? { ok: false, error: this.#notFound }
      : ok({ kind: 'conflict', current: latest });
  }
}
