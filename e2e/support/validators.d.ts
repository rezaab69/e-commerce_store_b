// The parts of the structured-data validator and its extractor the tests use: neither package
// ships types.
declare module '@marbec/web-auto-extractor' {
  // eslint-disable-next-line no-restricted-exports -- the package's own default export
  export default class WebAutoExtractor {
    constructor(options: { addLocation: boolean; embedSource: readonly string[] });
    parse(html: string): { readonly jsonld: Readonly<Record<string, readonly unknown[]>> };
  }
}

declare module '@adobe/structured-data-validator' {
  export interface ValidationIssue {
    readonly issueMessage: string;
    readonly severity: 'ERROR' | 'WARNING';
    readonly rootType?: string;
    readonly fieldNames?: readonly string[];
  }
  // eslint-disable-next-line no-restricted-exports -- the package's own default export
  export default class Validator {
    constructor(schemaOrg: unknown);
    validate(data: unknown): Promise<ValidationIssue[]>;
  }
}
