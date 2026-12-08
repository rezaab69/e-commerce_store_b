// The upload corpus of testing strategy §5.6 (P2.1.6): real images of every accepted type, and the
// hostile files inspection must refuse or defuse — scripted SVG, type-spoofed files, oversized and
// decompression-bomb images. Small enough to live in code; the raster images were produced by
// imgproxy from a generated PNG, the AVIF header is built by hand.
import { deflateSync } from 'node:zlib';

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/**
 * A PNG of `width` × `height` truecolour pixels. With `claimed`, the header states other
 * dimensions than the pixel data holds: how a decompression bomb announces itself.
 */
export function pngImage(
  width: number,
  height: number,
  claimed?: { readonly width: number; readonly height: number },
): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(claimed?.width ?? width, 0);
  header.writeUInt32BE(claimed?.height ?? height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows: number[] = [];
  for (let y = 0; y < height; y += 1) {
    rows.push(0);
    for (let x = 0; x < width; x += 1) rows.push((x * 37) % 256, (y * 53) % 256, 128);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from(rows))),
    chunk('IEND', new Uint8Array()),
  ]);
}

/** 3 × 2 pixels. */
export const JPEG_IMAGE = Buffer.from(
  '/9j/4QC8RXhpZgAASUkqAAgAAAAGABIBAwABAAAAAQAAABoBBQABAAAAVgAAABsBBQABAAAAXgAAACgBAwABAAAAAgAA' +
    'ABMCAwABAAAAAQAAAGmHBAABAAAAZgAAAAAAAABIAAAAAQAAAEgAAAABAAAABgAAkAcABAAAADAyMTABkQcABAAAAAEC' +
    'AwAAoAcABAAAADAxMDABoAMAAQAAAP//AAACoAQAAQAAAAMAAAADoAQAAQAAAAIAAAAAAAAA/9sAQwAGBAUGBQQGBgUG' +
    'BwcGCAoQCgoJCQoUDg8MEBcUGBgXFBYWGh0lHxobIxwWFiAsICMmJykqKRkfLTAtKDAlKCko/9sAQwEHBwcKCAoTCgoT' +
    'KBoWGigoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgo/8AAEQgAAgADAwEiAAIR' +
    'AQMRAf/EABUAAQEAAAAAAAAAAAAAAAAAAAAG/8QAHBAAAQMFAAAAAAAAAAAAAAAAAAIEBRUkMlPR/8QAFQEBAQAAAAAA' +
    'AAAAAAAAAAAAAwb/xAAcEQABAwUAAAAAAAAAAAAAAAAAAQMEMjRxcrH/2gAMAwEAAhEDEQA/AKyHi4+mN7FrjpTwAAuV' +
    'rkpYdu3qnD//2Q==',
  'base64',
);

/** 3 × 2 pixels. */
export const WEBP_IMAGE = Buffer.from(
  'UklGRh4BAABXRUJQVlA4WAoAAAAIAAAAAgAAAQAAVlA4ID4AAADQAQCdASoDAAIAAcAqJagCdAEO/gOOAAD+CyXbTMbR' +
    'gwNwKj2jlzwcUf75vYvv/8m//eb9jccD7//Jv5AAAEVYSUa6AAAARXhpZgAASUkqAAgAAAAGABIBAwABAAAAAQAAABoB' +
    'BQABAAAAVgAAABsBBQABAAAAXgAAACgBAwABAAAAAgAAABMCAwABAAAAAQAAAGmHBAABAAAAZgAAAAAAAABIAAAAAQAA' +
    'AEgAAAABAAAABgAAkAcABAAAADAyMTABkQcABAAAAAECAwAAoAcABAAAADAxMDABoAMAAQAAAP//AAACoAQAAQAAAAMA' +
    'AAADoAQAAQAAAAIAAAAAAAAA',
  'base64',
);

/** 3 × 2 pixels. */
export const GIF_IMAGE = Buffer.from(
  'R0lGODlhAwACAIIAAHQ2gMc2gHSzgCQ2gMezgCSzgAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQEAAAAACwAAAAA' +
    'AwACAAADBDgQJZQAOw==',
  'base64',
);

/** The header of a 4000 × 3000 AVIF: `ftyp` and the image's spatial extent. */
export const AVIF_HEADER = Buffer.from(
  'AAAAGGZ0eXBhdmlmAAAAAGF2aWZtaWYxAAAAMG1ldGEAAAAAAAAAJGlwcnAAAAAcaXBjbwAAABRpc3BlAAAAAAAAD6AA' +
    'AAu4',
  'base64',
);

export const SAFE_SVG =
  '<?xml version="1.0" encoding="UTF-8"?>\n<!-- A lamp -->\n' +
  '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ' +
  'width="40" height="30" viewBox="0 0 40 30"><defs><linearGradient id="g">' +
  '<stop offset="0" stop-color="#fc0"/></linearGradient></defs>' +
  '<rect width="40" height="30" fill="url(#g)"/><text x="2" y="20">Lamp &amp; co</text></svg>';

/** SVG that tries every way to run script or reach out; each must be gone after sanitizing. */
export const SCRIPTED_SVGS: Readonly<Record<string, string>> = Object.freeze({
  'script element': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  'event handler': '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><g/></svg>',
  'javascript link':
    '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><circle r="2"/></a></svg>',
  'xlink javascript':
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
    '<a xlink:href="javascript:alert(1)"><circle r="2"/></a></svg>',
  'foreign object':
    '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><body xmlns="http://www.w3.org/1999/xhtml">' +
    '<img src="x" onerror="alert(1)"/></body></foreignObject></svg>',
  'external use':
    '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://evil.example/x.svg#a"/></svg>',
  'external image':
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/track.png"/></svg>',
  'animated href':
    '<svg xmlns="http://www.w3.org/2000/svg"><a><animate attributeName="href" to="javascript:alert(1)"/>' +
    '<circle r="2"/></a></svg>',
  'set handler':
    '<svg xmlns="http://www.w3.org/2000/svg"><set attributeName="onmouseover" to="alert(1)"/></svg>',
  'css import':
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.example/x.css);</style></svg>',
  'css url':
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(https://evil.example/t)"/></svg>',
  'iframe in svg':
    '<svg xmlns="http://www.w3.org/2000/svg"><iframe src="javascript:alert(1)"></iframe></svg>',
});

/** Words none of which may survive sanitizing a scripted SVG. */
export const SCRIPT_MARKERS = Object.freeze([
  'script',
  'alert',
  'onload',
  'onerror',
  'onmouseover',
  'javascript:',
  'foreignObject',
  'evil.example',
  '@import',
  'iframe',
]);

/** Files that claim to be images and are not. */
export const SPOOFED_FILES: Readonly<Record<string, Buffer>> = Object.freeze({
  'HTML page': Buffer.from('<!doctype html><html><body><script>alert(1)</script></body></html>'),
  'HTML page with an SVG': Buffer.from(
    '<html><body><svg width="5" height="5"></svg><script>alert(1)</script></body></html>',
  ),
  'PDF document': Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF'),
  'JavaScript file': Buffer.from('alert(document.cookie)'),
  'Windows executable': Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]),
  'ZIP archive': Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(30)]),
});

/** An SVG whose document type declares entities: the "billion laughs". */
export const ENTITY_SVG =
  '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;">]>' +
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>&b;</text></svg>';
