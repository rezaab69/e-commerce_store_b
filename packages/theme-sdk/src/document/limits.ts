// The limits a template is validated against (NFR-SCAL-06): published, enforced on every write, and
// raised by configuration rather than code, so the validator takes them as an argument; plan
// entitlements may set lower values.

export interface TemplateLimits {
  readonly sectionsPerTemplate: number;
  readonly blocksPerSection: number;
}

/** The initial per-store limits of NFR-SCAL-06. */
export const DEFAULT_TEMPLATE_LIMITS: TemplateLimits = Object.freeze({
  sectionsPerTemplate: 25,
  blocksPerSection: 50,
});
