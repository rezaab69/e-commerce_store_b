import {
  MEDIA_CONTENT_TYPES,
  MEDIA_FAILURE_REASONS,
  MEDIA_MAX_BYTES,
  MEDIA_MAX_PIXELS,
  MEDIA_MAX_SIDE,
  MEDIA_SVG_MAX_BYTES,
} from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { MEDIA_FAILURE_REASONS as STORED_FAILURE_REASONS } from '@sb/db';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { cleanupActionOf } from './cleanup.ts';
import { renditionWidths } from './renditions.ts';
import { svgDocumentVerdict } from './svg-document.ts';
import {
  ACCEPTED_TYPES,
  cleanFilename,
  type FailureReason,
  judgeFile,
  MAX_BYTES,
  MAX_PIXELS,
  MAX_SIDE,
  type ProbeResult,
  storageKeyOf,
  SVG_MAX_BYTES,
  uploadIssues,
} from './upload-rules.ts';

const png = (width: number, height: number): ProbeResult => ({
  kind: 'image',
  type: 'png',
  width,
  height,
});

describe('the upload rules (MED-001)', () => {
  it('are the limits and types of the contracts and the table', () => {
    expect(MAX_BYTES).toBe(MEDIA_MAX_BYTES);
    expect(SVG_MAX_BYTES).toBe(MEDIA_SVG_MAX_BYTES);
    expect(MAX_PIXELS).toBe(MEDIA_MAX_PIXELS);
    expect(MAX_SIDE).toBe(MEDIA_MAX_SIDE);
    expect(Object.values(ACCEPTED_TYPES).sort()).toEqual([...MEDIA_CONTENT_TYPES].sort());
    const reasons: readonly FailureReason[] = MEDIA_FAILURE_REASONS;
    expect(reasons).toEqual(STORED_FAILURE_REASONS);
  });

  it('refuse an upload slot for an SVG larger than 2 MiB', () => {
    expect(uploadIssues({ contentType: 'image/svg+xml', byteSize: SVG_MAX_BYTES })).toEqual([]);
    expect(uploadIssues({ contentType: 'image/svg+xml', byteSize: SVG_MAX_BYTES + 1 })).toEqual([
      expect.objectContaining({ path: 'byteSize', code: 'too_large' }),
    ]);
    expect(uploadIssues({ contentType: 'image/png', byteSize: SVG_MAX_BYTES + 1 })).toEqual([]);
  });

  it('keep the last segment of a file name, without control characters', () => {
    expect(cleanFilename('C:\\Users\\ada\\lamp.png')).toBe('lamp.png');
    expect(cleanFilename('../../etc/passwd')).toBe('passwd');
    expect(cleanFilename('lamp\u0000\u202e gnp.exe')).toBe('lamp gnp.exe');
    expect(cleanFilename('  \u0007 ')).toBe('upload');
    expect(Array.from(cleanFilename('é'.repeat(300)))).toHaveLength(255);
    // A character outside the basic plane is never cut in half.
    expect(cleanFilename('😀'.repeat(300))).toBe('😀'.repeat(255));
  });

  it('place every original under its store and media', () => {
    expect(storageKeyOf('s1' as Uuid, 'm1' as Uuid)).toBe('stores/s1/media/m1/original');
  });
});

describe('judging a stored file (security §6.4)', () => {
  it('accepts an image of an accepted type by its own bytes, whatever was declared', () => {
    expect(judgeFile({ kind: 'image', type: 'jpg', width: 3, height: 2 }, 100, 100)).toEqual({
      ok: true,
      mimeType: 'image/jpeg',
      width: 3,
      height: 2,
    });
    expect(judgeFile({ kind: 'image', type: 'avif', width: 4000, height: 3000 }, 9, 9)).toEqual(
      expect.objectContaining({ ok: true, mimeType: 'image/avif' }),
    );
  });

  it('refuses files that are not accepted images: type-spoofed, unknown or broken', () => {
    const reason = (probe: ProbeResult): unknown => judgeFile(probe, 10, 10);
    expect(reason({ kind: 'unknown' })).toEqual({ ok: false, reason: 'unsupported_type' });
    expect(reason({ kind: 'image', type: 'heic', width: 1, height: 1 })).toEqual({
      ok: false,
      reason: 'unsupported_type',
    });
    expect(reason({ kind: 'image', type: 'toString', width: 1, height: 1 })).toEqual({
      ok: false,
      reason: 'unsupported_type',
    });
    expect(reason({ kind: 'unreadable' })).toEqual({ ok: false, reason: 'unreadable' });
    expect(reason(png(0, 5))).toEqual({ ok: false, reason: 'unreadable' });
    expect(reason(png(Number.NaN, 5))).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('refuses decompression bombs: too many pixels or too long a side', () => {
    expect(judgeFile(png(MAX_SIDE, 3_000), 10, 10).ok).toBe(true);
    expect(judgeFile(png(MAX_SIDE + 1, 1), 10, 10)).toEqual({
      ok: false,
      reason: 'dimensions_too_large',
    });
    expect(judgeFile(png(10_000, 5_001), 10, 10)).toEqual({
      ok: false,
      reason: 'dimensions_too_large',
    });
    expect(judgeFile(png(100_000, 100_000), 10, 10)).toEqual({
      ok: false,
      reason: 'dimensions_too_large',
    });
  });

  it('refuses a file of another size than declared, or too large', () => {
    expect(judgeFile(png(1, 1), 11, 10)).toEqual({ ok: false, reason: 'size_mismatch' });
    expect(judgeFile(png(1, 1), MAX_BYTES + 1, MAX_BYTES + 1)).toEqual({
      ok: false,
      reason: 'too_large',
    });
    const svg: ProbeResult = { kind: 'image', type: 'svg', width: 10, height: 10 };
    expect(judgeFile(svg, SVG_MAX_BYTES + 1, null)).toEqual({ ok: false, reason: 'too_large' });
    expect(judgeFile(svg, 500, null)).toEqual(expect.objectContaining({ ok: true }));
  });
});

describe('SVG documents', () => {
  it('start with their svg element, after a declaration and comments', () => {
    expect(svgDocumentVerdict('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe('svg');
    expect(
      svgDocumentVerdict('\uFEFF<?xml version="1.0"?>\n<!-- by hand -->\n<!--x--><svg>\n</svg>'),
    ).toBe('svg');
  });

  it('are not HTML pages that contain an SVG, nor anything else', () => {
    expect(svgDocumentVerdict('<html><body><svg width="5" height="5"></svg></body></html>')).toBe(
      'not_svg',
    );
    expect(svgDocumentVerdict('<svgx/>')).toBe('not_svg');
    expect(svgDocumentVerdict('<?xml version="1.0"')).toBe('not_svg');
    expect(svgDocumentVerdict('<!-- never closed <svg/>')).toBe('not_svg');
  });

  it('refuse document types, which declare entities', () => {
    expect(
      svgDocumentVerdict('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>'),
    ).toBe('unsafe');
    expect(svgDocumentVerdict('<svg><!entity x "y"></svg>')).toBe('unsafe');
  });

  it('are judged in linear time, however many unclosed comments a file holds', () => {
    const hostile = '<!--'.repeat(200_000);
    const started = performance.now();
    expect(svgDocumentVerdict(hostile)).toBe('not_svg');
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe('renditions (MED-002)', () => {
  it('offer the standard widths the original covers', () => {
    expect(renditionWidths(4_000, false)).toEqual([320, 640, 960, 1280, 1920, 2560]);
    expect(renditionWidths(1_000, false)).toEqual([320, 640, 960]);
    expect(renditionWidths(200, false)).toEqual([200]);
  });

  it('scale vector images up to 1280 pixels, whatever size they declare', () => {
    expect(renditionWidths(24, true)).toEqual([320, 640, 960, 1280]);
  });

  it('never offer a width larger than the original', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: MAX_SIDE }), (width) => {
        const widths = renditionWidths(width, false);
        expect(widths.length).toBeGreaterThan(0);
        expect(widths.every((candidate) => candidate <= width)).toBe(true);
      }),
    );
  });
});

describe('cleanup (P2.1.5)', () => {
  const now = new Date('2026-12-08T12:00:00.000Z');
  const hoursAgo = (hours: number): Date => new Date(now.getTime() - hours * 3_600_000);
  const facts = (
    status: 'pending' | 'processing' | 'ready' | 'failed',
    hours: number,
    deleted = false,
  ) => ({
    status,
    createdAt: hoursAgo(hours),
    updatedAt: hoursAgo(hours),
    deletedAt: deleted ? hoursAgo(0) : null,
  });

  it('purges deleted media at once, abandoned and failed uploads after a day', () => {
    expect(cleanupActionOf(facts('ready', 1, true), now)).toBe('purge');
    expect(cleanupActionOf(facts('pending', 23), now)).toBe('keep');
    expect(cleanupActionOf(facts('pending', 24), now)).toBe('purge');
    expect(cleanupActionOf(facts('failed', 23), now)).toBe('keep');
    expect(cleanupActionOf(facts('failed', 24), now)).toBe('purge');
  });

  it('asks again for an inspection that has taken an hour, and keeps ready media', () => {
    expect(cleanupActionOf(facts('processing', 0.5), now)).toBe('keep');
    expect(cleanupActionOf(facts('processing', 1), now)).toBe('reinspect');
    expect(cleanupActionOf(facts('ready', 10_000), now)).toBe('keep');
  });
});
