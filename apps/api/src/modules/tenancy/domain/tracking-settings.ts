// Settings → Tracking & consent (SFR-011, SFR-012): the pixels of a store and when its visitors are
// asked. Kept as the `tracking` document of `store_settings`, read here with a default for every
// part a store has not set.

/** The same list as the contract's (`@sb/contracts` tracking settings). */
const CONSENT_MODES = ['where_required', 'everywhere'] as const;

export interface TrackingDocument {
  /** Where visitors are asked before anything that is not necessary. */
  readonly consent: (typeof CONSENT_MODES)[number];
  /** Identifiers of the services, empty for none; checked by the contract when written. */
  readonly googleAnalyticsId: string;
  readonly metaPixelId: string;
  readonly tagManagerId: string;
}

/** The document as stored, with the default for what is missing or malformed. */
export function readTrackingDocument(stored: unknown): TrackingDocument {
  const document: Record<string, unknown> =
    typeof stored === 'object' && stored !== null ? { ...stored } : {};
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    consent: CONSENT_MODES.find((mode) => mode === document.consent) ?? 'where_required',
    googleAnalyticsId: text(document.googleAnalyticsId),
    metaPixelId: text(document.metaPixelId),
    tagManagerId: text(document.tagManagerId),
  };
}
