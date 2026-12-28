// The policies the delivery pipeline enforces. Changing this file changes what may merge, so it
// is owned by the code owners of the pipeline (.github/CODEOWNERS).
import type { AuditPolicy } from './audit.ts';
import type { Budget } from './budgets.ts';
import type { ContractDiffPolicy } from './contracts.ts';
import type { LicensePolicy } from './licenses.ts';

/**
 * Licenses any dependency may carry (engineering standards §11.7). Strong copyleft (GPL, AGPL),
 * source-available licenses (SSPL, BUSL) and non-commercial terms are absent on purpose; a
 * package under any other license needs a reviewed exception below.
 */
export const LICENSE_POLICY: LicensePolicy = {
  allowed: [
    // Permissive.
    'MIT',
    // MIT without the attribution clause (nodemailer).
    'MIT-0',
    'ISC',
    '0BSD',
    'BSD-2-Clause',
    'BSD-3-Clause',
    'Apache-2.0',
    'BlueOak-1.0.0',
    'Unlicense',
    'CC0-1.0',
    'Python-2.0',
    // Attribution only; used for data, such as the browser-support tables of caniuse-lite.
    'CC-BY-4.0',
    // Copyleft per file: using MPL files unmodified, as the tooling does, creates no obligation;
    // a modified MPL file would have to be published.
    'MPL-2.0',
  ],
  exceptions: [
    {
      package: '@img/sharp-libvips-*',
      license: 'LGPL-3.0-or-later',
      reason:
        'libvips, the image library of sharp, which Next.js loads to optimize images. It is ' +
        'linked dynamically and not modified, which is what the LGPL asks.',
    },
    {
      package: '@img/sharp-*',
      license: 'Apache-2.0 AND LGPL-3.0-or-later',
      reason:
        'sharp with libvips bundled, as published for Windows and macOS: Apache-2.0 for sharp, ' +
        'the LGPL for the unmodified, dynamically linked libvips.',
    },
    {
      package: '@fontsource-variable/*',
      license: 'OFL-1.1',
      reason:
        'The curated fonts of the storefront (P3.8.5), served unmodified to shoppers. The SIL ' +
        'Open Font License allows using, bundling and serving the fonts with any software, ' +
        'commercial included; it forbids selling the fonts by themselves and naming a modified ' +
        'version after the original, neither of which the platform does. Each package keeps ' +
        'its license file.',
    },
    {
      package: '@fontsource/*',
      license: 'OFL-1.1',
      reason:
        'The fonts of invoices and packing slips (P6.7.1), of which the PDF files hold the ' +
        'letters they use. The SIL Open Font License says that documents made with the fonts ' +
        'are free of its terms; the packages are bundled unmodified, with their license files.',
    },
  ],
};

/**
 * Non-functional requirements NFR-SEC-06 and NFR-SEC-08: a high or critical advisory blocks the
 * pipeline until it is fixed, or until a reviewed exception records why it cannot be exploited.
 * An exception lapses after at most 30 days and is then reviewed again. Moderate and low
 * advisories are reported on every run and in the nightly audit.
 */
export const AUDIT_POLICY: AuditPolicy = {
  blockingSeverities: ['high', 'critical'],
  maxExceptionDays: 30,
  exceptions: [],
};

/**
 * Bundle budgets of Vite builds (non-functional requirements §2). The storefront's, per template
 * (NFR-PERF-06), are measured in a browser by `e2e/quality/budgets.quality.ts`: every template
 * renders through one Next.js route, so its build cannot tell them apart (P3-WP10).
 */
export const BUDGETS: readonly Budget[] = [
  {
    name: 'Admin initial JavaScript',
    requirement: 'NFR-PERF-05',
    directory: 'apps/admin/dist',
    maxGzipBytes: 300_000,
  },
];

/**
 * The API contract diff (API design §9). oasdiff fails on every value added to a response
 * enumeration, but within a major version new enumeration values are additive, and clients must
 * accept an error `code` they do not know (API design §7). Every other breaking check stays an
 * error.
 */
export const CONTRACT_DIFF_POLICY: ContractDiffPolicy = {
  warnings: [
    {
      rule: 'response-property-enum-value-added',
      reason:
        'API design §9 counts a new enumeration value as additive; a new error code such as precondition_required must not need a new major version.',
    },
    {
      rule: 'response-required-property-added',
      reason:
        'API design §9 counts new response fields as additive, those that are always there included.',
    },
    {
      // Only for the change that adds P8-WP1. Remove it once that is on main: from then on this rule
      // finds a route that really stops being public.
      rule: 'api-security-anonymous-access-removed',
      reason:
        'Until P8-WP1 the documents did not say that a credential is needed, which every one of these routes always asked for.',
    },
  ],
};
