// Saved sections (P5-WP11; THM-018): the store's own, for whoever may edit its themes. What is
// saved has the shape of sections in a template document; whether a theme takes it is asked when
// it is put into one, by the same validation as any change of a template.
import { SAVED_SECTION_SIZE_MAX, SAVED_SECTIONS_MAX } from '@sb/contracts';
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
  validationError,
} from '@sb/core';
import { templateDocumentSchema } from '@sb/theme-sdk/document';

import type { JsonObject } from './ports.ts';

export interface SavedSectionRecord {
  readonly id: Uuid;
  readonly name: string;
  readonly themeSlug: string;
  readonly sections: readonly JsonObject[];
  readonly createdBy: Uuid | null;
  readonly createdAt: Date;
}

export interface SavedSectionRepository {
  /** By name. */
  list(): Promise<readonly SavedSectionRecord[]>;
  find(id: Uuid): Promise<SavedSectionRecord | null>;
  /** Another one of this name, case aside. */
  named(name: string): Promise<Uuid | null>;
  count(): Promise<number>;
  /** Changes one at a time in each store, so that names and the limit hold. */
  lock(): Promise<void>;
  insert(saved: SavedSectionRecord): Promise<void>;
  rename(id: Uuid, name: string): Promise<void>;
  remove(id: Uuid): Promise<void>;
}

export interface SavedSectionDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly saved: () => SavedSectionRepository;
}

const NOT_FOUND = notFoundError('Saved section');
const NAME_TAKEN = appError('conflict', 'There is a saved section with this name.', {
  meta: { reason: 'name_taken' },
});
const TOO_MANY = appError('conflict', 'There are too many saved sections. Delete one first.', {
  meta: { reason: 'saved_section_limit' },
});

/** What keeps `sections` from being saved: their shape or their size. */
function problemOf(sections: readonly JsonObject[]): AppError | null {
  if (JSON.stringify(sections).length > SAVED_SECTION_SIZE_MAX) {
    return validationError([
      {
        path: 'sections',
        code: 'too_big',
        message: `At most ${String(SAVED_SECTION_SIZE_MAX)} characters as JSON.`,
      },
    ]);
  }
  const keyed = sections.map((section, index) => [`s${String(index)}`, section] as const);
  const parsed = templateDocumentSchema.safeParse({
    schemaVersion: 1,
    sections: Object.fromEntries(keyed),
    order: keyed.map(([key]) => key),
  });
  if (parsed.success) return null;
  return validationError(
    parsed.error.issues.map(({ path, code, message }) => ({
      // `sections.s0.type` of the document is `sections[0].type` of the request.
      path: path
        .map(String)
        .join('.')
        .replace(/^sections\.s(\d+)/, 'sections[$1]'),
      code,
      message,
    })),
  );
}

export class SavedSections {
  readonly #deps: SavedSectionDependencies;

  constructor(deps: SavedSectionDependencies) {
    this.#deps = deps;
  }

  list(): Promise<readonly SavedSectionRecord[]> {
    return this.#deps.saved().list();
  }

  async save(
    createdBy: Uuid | null,
    { name, themeSlug, sections }: Pick<SavedSectionRecord, 'name' | 'themeSlug' | 'sections'>,
  ): Promise<Result<SavedSectionRecord, AppError>> {
    const problem = problemOf(sections);
    if (problem !== null) return err(problem);
    const repository = this.#deps.saved();
    await repository.lock();
    if ((await repository.named(name)) !== null) return err(NAME_TAKEN);
    if ((await repository.count()) >= SAVED_SECTIONS_MAX) return err(TOO_MANY);
    const saved: SavedSectionRecord = {
      id: this.#deps.ids.next(),
      name,
      themeSlug,
      sections,
      createdBy,
      createdAt: this.#deps.clock.now(),
    };
    await repository.insert(saved);
    return ok(saved);
  }

  async rename(id: Uuid, name: string): Promise<Result<SavedSectionRecord, AppError>> {
    const repository = this.#deps.saved();
    await repository.lock();
    const saved = await repository.find(id);
    if (saved === null) return err(NOT_FOUND);
    const known = await repository.named(name);
    if (known !== null && known !== id) return err(NAME_TAKEN);
    await repository.rename(id, name);
    return ok({ ...saved, name });
  }

  async delete(id: Uuid): Promise<Result<SavedSectionRecord, AppError>> {
    const saved = await this.#deps.saved().find(id);
    if (saved === null) return err(NOT_FOUND);
    await this.#deps.saved().remove(id);
    return ok(saved);
  }
}
