// Images that arrive as bytes rather than through an upload slot (P2.7.3): an import fetched them
// from the addresses in its file. The bytes are judged here, as the inspection judges an upload,
// and the image is ready at once. An image the store already has, with the same content, is used
// again rather than stored twice, so importing a file again adds no media. The record is written
// first (`pending`), then the file, then the record is made ready: each database step is a unit of
// its own, and a step that never ran leaves a pending record the nightly cleanup removes.
import { MEDIA_ALT_MAX_LENGTH } from '@sb/contracts';
import { err, ok, type Result, type Uuid } from '@sb/core';

import { cleanFilename, type FailureReason, storageKeyOf } from '../domain/upload-rules.ts';
import { checksumOf, judgeImage } from './judgement.ts';
import type { InStore, MediaDependencies } from './ports.ts';

/** Why an image was refused: what inspection would have answered, or no room in the plan. */
export type ImageRefusal = Exclude<FailureReason, 'missing' | 'size_mismatch'> | 'storage_full';

export interface ImportedImage {
  readonly id: Uuid;
  /** A ready image with the same content was used. */
  readonly reused: boolean;
}

export class MediaImports {
  readonly #deps: MediaDependencies;

  constructor(deps: MediaDependencies) {
    this.#deps = deps;
  }

  /** Whether the bytes may be shown; stores nothing. */
  checkImage(bytes: Uint8Array): Result<void, ImageRefusal> {
    const verdict = judgeImage(this.#deps, bytes, null);
    return verdict.ok ? ok(undefined) : err(verdict.reason as ImageRefusal);
  }

  /** In the open unit: the ready image with exactly these bytes, if the store has one. */
  async findByContent(bytes: Uint8Array): Promise<Uuid | null> {
    const found = await this.#deps.media().findReadyByChecksum(checksumOf(bytes));
    return found?.id ?? null;
  }

  /**
   * Stores the bytes as a ready image of the library, or finds the one that has them. Opens its own
   * units through `inStore`, and writes to storage between them: call it outside a unit.
   */
  async importImage(
    storeId: Uuid,
    file: {
      readonly bytes: Uint8Array;
      readonly filename: string;
      /** Alternative text for an image that is new to the library. */
      readonly alt?: string | null;
    },
    inStore: InStore,
  ): Promise<Result<ImportedImage, ImageRefusal>> {
    const verdict = judgeImage(this.#deps, file.bytes, null);
    // Neither reason applies without a declared size or a stored file.
    if (!verdict.ok) return err(verdict.reason as ImageRefusal);
    const { facts } = verdict;
    const existing = await inStore(() => this.#deps.media().findReadyByChecksum(facts.checksum));
    if (existing !== null) return ok({ id: existing.id, reused: true });

    const room = await inStore(async () =>
      this.#deps.limits.allowsMore(
        storeId,
        await this.#deps.media().usedBytes(),
        verdict.bytes.byteLength,
      ),
    );
    if (!room.ok) return err('storage_full');
    const id = this.#deps.ids.next();
    const storageKey = storageKeyOf(storeId, id);
    await inStore(() =>
      this.#deps.media().insert({
        id,
        storageKey,
        mimeType: facts.mimeType,
        byteSize: facts.byteSize,
        filename: cleanFilename(file.filename),
        createdAt: this.#deps.clock.now(),
      }),
    );
    await this.#deps.storage.write(storageKey, verdict.bytes, facts.mimeType);
    const placeholderColor = await this.#deps.colors.averageColor(storageKey);
    await inStore(async () => {
      const now = this.#deps.clock.now();
      const media = this.#deps.media();
      if ((await media.startProcessing(id, now)) === null) {
        throw new Error(`Imported media ${id} is no longer pending`);
      }
      if (!(await media.finishReady(id, { ...facts, placeholderColor }, now))) {
        throw new Error(`Imported media ${id} could not be made ready`);
      }
      const alt = file.alt?.trim().slice(0, MEDIA_ALT_MAX_LENGTH) ?? '';
      if (alt === '') return;
      const stored = await media.find(id);
      if (stored !== null) await media.update(id, { alt }, stored.version, now);
    });
    return ok({ id, reused: false });
  }
}
