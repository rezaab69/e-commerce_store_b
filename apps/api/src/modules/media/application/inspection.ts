// Inspection of an uploaded file (system architecture §12; security §6.4), run by the worker. The
// file's own bytes decide: its real type is sniffed, it is measured, and an SVG is sanitized and
// written back in place of what was uploaded. Each database step is a unit of its own and the
// storage calls happen between them, so no transaction waits on the network.
import { createHash } from 'node:crypto';

import type { Uuid } from '@sb/core';

import { svgDocumentVerdict } from '../domain/svg-document.ts';
import {
  type FailureReason,
  judgeFile,
  MAX_BYTES,
  SVG_MIME_TYPE,
  type Verdict,
} from '../domain/upload-rules.ts';
import type { InStore, MediaDependencies, ReadyFacts } from './ports.ts';

export type InspectionOutcome = 'ready' | 'failed' | 'skipped';

interface Accepted {
  readonly ok: true;
  readonly facts: ReadyFacts;
}

interface Refused {
  readonly ok: false;
  readonly reason: FailureReason;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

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
    const ready = await inStore(() =>
      this.#deps.media().finishReady(mediaId, outcome.facts, this.#deps.clock.now()),
    );
    return ready ? 'ready' : 'skipped';
  }

  async #judge(
    storageKey: string,
    bytes: Uint8Array,
    declaredByteSize: number,
  ): Promise<Accepted | Refused> {
    const verdict = judgeFile(this.#deps.probe.probe(bytes), bytes.length, declaredByteSize);
    if (!verdict.ok) return verdict;
    if (verdict.mimeType !== SVG_MIME_TYPE) return accepted(verdict, bytes);

    const safe = this.#sanitizeSvg(bytes);
    if (!safe.ok) return safe;
    const rewritten = judgeFile(this.#deps.probe.probe(safe.bytes), safe.bytes.length, null);
    if (!rewritten.ok || rewritten.mimeType !== SVG_MIME_TYPE) {
      return { ok: false, reason: 'unsafe_svg' };
    }
    await this.#deps.storage.write(storageKey, safe.bytes, SVG_MIME_TYPE);
    return accepted(rewritten, safe.bytes);
  }

  #sanitizeSvg(bytes: Uint8Array): { readonly ok: true; readonly bytes: Uint8Array } | Refused {
    let text: string;
    try {
      text = utf8.decode(bytes);
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
    const document = svgDocumentVerdict(text);
    if (document === 'not_svg') return { ok: false, reason: 'unsupported_type' };
    if (document === 'unsafe') return { ok: false, reason: 'unsafe_svg' };
    const sanitized = this.#deps.sanitizer.sanitize(text);
    return sanitized === null
      ? { ok: false, reason: 'unsafe_svg' }
      : { ok: true, bytes: new TextEncoder().encode(sanitized) };
  }
}

function accepted(verdict: Verdict & { readonly ok: true }, bytes: Uint8Array): Accepted {
  return {
    ok: true,
    facts: {
      mimeType: verdict.mimeType,
      byteSize: bytes.length,
      width: verdict.width,
      height: verdict.height,
      checksum: createHash('sha256').update(bytes).digest('hex'),
    },
  };
}
