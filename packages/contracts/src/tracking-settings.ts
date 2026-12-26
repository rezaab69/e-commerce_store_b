// What a store tells the browser about measuring its visitors (SFR-011, SFR-012). A file of its own:
// both the settings of the Admin API and the Storefront API's store have it.
import { z } from 'zod';

/** Where visitors are asked: where the law asks for consent, or everywhere. */
export const CONSENT_MODES = ['where_required', 'everywhere'] as const;

/** An identifier the service gave out, or empty for none. Nothing else can reach a page. */
const identifier = (pattern: RegExp, description: string) =>
  z
    .string()
    .trim()
    // nosemgrep: ajinabraham.njsscan.dos.regex_injection.regex_injection_dos -- made of the constants of this file, never of input
    .regex(new RegExp(`^(?:${pattern.source})?$`))
    .meta({ description: `${description}; empty for none.` });

export const trackingFields = {
  consent: z.enum(CONSENT_MODES).meta({
    description:
      '`where_required`: visitors are asked in regions where the law wants consent before ' +
      'anything that is not necessary; elsewhere they can refuse. `everywhere`: always asked.',
  }),
  googleAnalyticsId: identifier(/G-[A-Z0-9]{4,16}/, 'A Google Analytics 4 measurement ID'),
  metaPixelId: identifier(/[0-9]{8,20}/, 'A Meta pixel ID'),
  tagManagerId: identifier(/GTM-[A-Z0-9]{4,12}/, 'A Google Tag Manager container ID'),
};

export const StorefrontTracking = z
  .object(trackingFields)
  .meta({ id: 'StorefrontTracking', description: 'Pixels and when visitors are asked.' });
