// Saved sections in the Admin API (P5-WP11; THM-018). The tenant interceptor admits the caller,
// checks `themes:read` or `themes:write` and opens the store's unit of work.
import { Controller, Inject } from '@nestjs/common';
import {
  createSavedSection,
  deleteSavedSection,
  listSavedSections,
  renameSavedSection,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { type SavedSectionRecord, SavedSections } from '../application/saved-sections.ts';

type SavedBody = RouteReplyBody<typeof createSavedSection, 201>;

const savedBody = ({
  id,
  name,
  themeSlug,
  sections,
  createdAt,
}: SavedSectionRecord): SavedBody => ({
  id: encodeTypeId(ID_PREFIXES.savedSection, id),
  name,
  themeSlug,
  sections: sections.map((section) => ({ ...section })),
  createdAt: createdAt.toISOString(),
});

function uuidOf(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.savedSection, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Saved section'));
  return decoded.value;
}

@Controller()
export class SavedSectionsController {
  readonly #saved: SavedSections;

  constructor(@Inject(SavedSections) saved: SavedSections) {
    this.#saved = saved;
  }

  @Endpoint(listSavedSections)
  async listSavedSections(): Promise<RouteReplyBody<typeof listSavedSections, 200>> {
    return { data: (await this.#saved.list()).map(savedBody) };
  }

  @Endpoint(createSavedSection)
  async createSavedSection(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createSavedSection>,
  ): Promise<SavedBody> {
    const createdBy = store.actor.kind === 'user' ? store.actor.userId : null;
    const saved = orProblem(await this.#saved.save(createdBy, body));
    noteAudit({ name: saved.name });
    return savedBody(saved);
  }

  @Endpoint(renameSavedSection)
  async renameSavedSection(
    @ContractInput() { params, body }: RouteInput<typeof renameSavedSection>,
  ): Promise<SavedBody> {
    const saved = orProblem(await this.#saved.rename(uuidOf(params.savedSectionId), body.name));
    noteAudit({ name: saved.name });
    return savedBody(saved);
  }

  @Endpoint(deleteSavedSection)
  async deleteSavedSection(
    @ContractInput() { params }: RouteInput<typeof deleteSavedSection>,
  ): Promise<void> {
    const saved = orProblem(await this.#saved.delete(uuidOf(params.savedSectionId)));
    noteAudit({ name: saved.name });
  }
}
