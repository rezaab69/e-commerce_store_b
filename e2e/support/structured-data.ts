// Structured data as search engines read it (P3-WP8 Verify): the page's JSON-LD, extracted and
// checked against schema.org and Google's rich-result requirements by Adobe's validator. The
// schema.org vocabulary is kept here, release 30.1, so a run needs no network and gives the same
// answer every time; replace the file to follow a later release.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

import Validator, { type ValidationIssue } from '@adobe/structured-data-validator';
import WebAutoExtractor from '@marbec/web-auto-extractor';

const SCHEMA_ORG: unknown = JSON.parse(
  gunzipSync(
    readFileSync(new URL('../fixtures/schemaorg-30.1-all-https.jsonld.gz', import.meta.url)),
  ).toString('utf8'),
);

export interface StructuredData {
  /** The JSON-LD types on the page, as `@type` names. */
  readonly types: readonly string[];
  /** What the validator reports as errors; warnings name optional fields and are left out. */
  readonly errors: readonly ValidationIssue[];
}

export async function structuredDataOf(html: string): Promise<StructuredData> {
  const data = new WebAutoExtractor({
    addLocation: true,
    embedSource: ['rdfa', 'microdata'],
  }).parse(html);
  const issues = await new Validator(SCHEMA_ORG).validate(data);
  return {
    types: Object.keys(data.jsonld),
    errors: issues.filter((issue) => issue.severity === 'ERROR'),
  };
}
