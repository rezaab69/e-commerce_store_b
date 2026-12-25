// Which hostnames a merchant may connect (DOM-002, DOM-004; security §4, T13). What merchants paste is
// often an address, `https://www.brand.com/`: its hostname is taken from it. The platform's own
// names, names that are never public, and those the operator blocks are refused before anything
// about them is stored or looked up.
import { appError, type AppError, err, ok, type Result, validationError } from '@sb/core';

/** DNS names of two labels or more, whose last is no number: an IP address is no hostname. */
const HOSTNAME =
  /^(?=.{4,253}$)(?:[a-z0-9_](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/;

/** Endings that never name anything on the public internet (RFC 2606, 6761, 6762, 7686, 8375). */
const PRIVATE_ENDINGS = [
  'localhost',
  'local',
  'internal',
  'intranet',
  'lan',
  'home',
  'corp',
  'test',
  'example',
  'invalid',
  'onion',
  'arpa',
  'example.com',
  'example.net',
  'example.org',
] as const;

export interface HostnameRules {
  /** The platform's own domains: they and every name under them are refused. */
  readonly platformDomains: readonly string[];
  /** Domains the operator blocks, with every name under them. */
  readonly blocked: readonly string[];
  /** Whether names under `.localhost` may be connected: on a developer's machine. */
  readonly allowLocalhost: boolean;
}

/** Whether `hostname` is `domain` or a name under it. */
function isWithin(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function hostnameOf(input: string): string | null {
  const text = input.trim();
  // A colon that is not the scheme's would be a port, which no domain has.
  const address = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(address)) return null;
  const { hostname, port, username } = new URL(address);
  if (port !== '' || username !== '') return null;
  // `URL` lowercases and writes international names in their ASCII form (punycode).
  const name = hostname.replace(/\.$/, '');
  return HOSTNAME.test(name) && !name.includes('_') ? name : null;
}

/** The hostname in what a merchant typed, when it may be connected. */
export function connectableHostname(input: string, rules: HostnameRules): Result<string, AppError> {
  const hostname = hostnameOf(input);
  if (hostname === null) {
    return err(
      validationError([
        {
          path: 'hostname',
          code: 'invalid_hostname',
          message: 'Must be a domain name, such as www.brand.com.',
        },
      ]),
    );
  }
  if (rules.allowLocalhost && isWithin(hostname, 'localhost')) {
    if (!rules.platformDomains.some((domain) => isWithin(hostname, domain))) return ok(hostname);
  }
  const refused = [...rules.platformDomains, ...PRIVATE_ENDINGS, ...rules.blocked].some((domain) =>
    isWithin(hostname, domain),
  );
  return refused
    ? err(
        validationError([
          {
            path: 'hostname',
            code: 'hostname_not_allowed',
            message: 'This domain cannot be connected.',
          },
        ]),
      )
    : ok(hostname);
}

/** The refusal of a hostname that serves another store. */
export function hostnameTaken(): AppError {
  return appError('conflict', 'This domain is connected to another store.', {
    issues: [
      {
        path: 'hostname',
        code: 'taken',
        message:
          'Connected to another store. Remove it there, or remove its TXT record: it is released a few days later.',
      },
    ],
  });
}
