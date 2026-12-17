// Inspection of an uploaded file (system architecture §12; security §6.4), run by the worker. The
// file's own bytes decide: its real type is sniffed, it is measured, and an SVG is sanitized and
// written back in place of what was uploaded. The image service then tells its color on average,
// which pages show while it loads (P3.8.4). Each database step is a unit of its own and the
// storage calls happen between them, so no transaction waits on the network.
import type { Uuid } from '@sb/core';

import { MAX_BYTES } from '../domain/upload-rules.ts';
import { type Accepted, judgeImage, type Refused } from './judgement.ts';
import type { InStore, MediaDependencies } from './ports.ts';

export type InspectionOutcome = 'ready' | 'failed' | 'skipped';

export class InspectMedia {
  readonly #deps: MediaDependencies;

  constructor(deps: MediaDependencies) {
    this.#deps = deps;
  }

  /** Idempotent: media that is no longer `processing` is left alone. */
  async execute(mediaId: Uuid, inStore: InStore): Promise<InspectionOutcome> {
    const record = await inStore(() => this.#deps.media().find(mediaId));
    if (record?.status !== 'processing') return 'skipped';
    const { storageKey } = record;

    const stored = await this.#deps.storage.read(storageKey, MAX_BYTES);
    const outcome =
      stored === null
        ? ({ ok: false, reason: 'missing' } satisfies Refused)
        : await this.#judge(storageKey, stored, record.byteSize);

    if (!outcome.ok) {
      const failed = await inStore(() =>
        this.#deps.media().finishFailed(mediaId, outcome.reason, this.#deps.clock.now()),
      );
      // The file is never shown; it goes now rather than with the nightly cleanup.
      if (failed) await this.#deps.storage.remove([storageKey]);
      return failed ? 'failed' : 'skipped';
    }
    // Asked once the file is stored as it will be shown, outside every unit of work.
    const placeholderColor = await this.#deps.colors.averageColor(storageKey);
    const ready = await inStore(() =>
      this.#deps
        .media()
        .finishReady(mediaId, { ...outcome.facts, placeholderColor }, this.#deps.clock.now()),
    );
    return ready ? 'ready' : 'skipped';
  }

  async #judge(
    storageKey: string,
    bytes: Uint8Array,
    declaredByteSize: number,
  ): Promise<Accepted | Refused> {
    const verdict = judgeImage(this.#deps, bytes, declaredByteSize);
    if (verdict.ok && verdict.rewritten) {
      await this.#deps.storage.write(storageKey, verdict.bytes, verdict.facts.mimeType);
    }
    return verdict;
  }
}
