// What a file's own bytes say about it (system architecture §12; security §6.4): its real type is
// sniffed, it is measured, and an SVG is sanitized. Shared by the inspection of uploads and by
// images imported from bytes (P2-WP7); neither trusts a declared type.
import { createHash } from 'node:crypto';

import { svgDocumentVerdict } from '../domain/svg-document.ts';
import {
  type FailureReason,
  judgeFile,
  SVG_MIME_TYPE,
  type Verdict,
} from '../domain/upload-rules.ts';
import type { MediaDependencies, ReadyFacts } from './ports.ts';

/** What the bytes alone tell; the image's color is asked of the image service once it is stored. */
type JudgedFacts = Omit<ReadyFacts, 'placeholderColor'>;

export interface Accepted {
  readonly ok: true;
  readonly facts: JudgedFacts;
  /** The bytes to keep: the file as it came, or a sanitized SVG. */
  readonly bytes: Uint8Array;
  /** Whether `bytes` differ from the file, which must then be written back. */
  readonly rewritten: boolean;
}

export interface Refused {
  readonly ok: false;
  readonly reason: FailureReason;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

function accepted(
  verdict: Verdict & { readonly ok: true },
  bytes: Uint8Array,
  rewritten: boolean,
): Accepted {
  return {
    ok: true,
    facts: {
      mimeType: verdict.mimeType,
      byteSize: bytes.length,
      width: verdict.width,
      height: verdict.height,
      checksum: checksumOf(bytes),
    },
    bytes,
    rewritten,
  };
}

/** SHA-256 of the bytes, hexadecimal: the media's `checksum`. */
export function checksumOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function sanitizeSvg(
  deps: Pick<MediaDependencies, 'sanitizer'>,
  bytes: Uint8Array,
): { readonly ok: true; readonly bytes: Uint8Array } | Refused {
  let text: string;
  try {
    text = utf8.decode(bytes);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  const document = svgDocumentVerdict(text);
  if (document === 'not_svg') return { ok: false, reason: 'unsupported_type' };
  if (document === 'unsafe') return { ok: false, reason: 'unsafe_svg' };
  const sanitized = deps.sanitizer.sanitize(text);
  return sanitized === null
    ? { ok: false, reason: 'unsafe_svg' }
    : { ok: true, bytes: new TextEncoder().encode(sanitized) };
}

/** Whether the bytes may be shown, and as what; `declaredByteSize` when a slot declared one. */
export function judgeImage(
  deps: Pick<MediaDependencies, 'probe' | 'sanitizer'>,
  bytes: Uint8Array,
  declaredByteSize: number | null,
): Accepted | Refused {
  const verdict = judgeFile(deps.probe.probe(bytes), bytes.length, declaredByteSize);
  if (!verdict.ok) return verdict;
  if (verdict.mimeType !== SVG_MIME_TYPE) return accepted(verdict, bytes, false);

  const safe = sanitizeSvg(deps, bytes);
  if (!safe.ok) return safe;
  const rewritten = judgeFile(deps.probe.probe(safe.bytes), safe.bytes.length, null);
  if (!rewritten.ok || rewritten.mimeType !== SVG_MIME_TYPE) {
    return { ok: false, reason: 'unsafe_svg' };
  }
  return accepted(rewritten, safe.bytes, true);
}
