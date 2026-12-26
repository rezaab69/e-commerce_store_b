// The port to what serves stores' own domains (system architecture §13; P5.7.1): the edge that
// answers for a hostname and makes its certificate, and the DNS that says who controls it. The
// platform's own edge makes a certificate on a hostname's first visit (`edge-domains.ts`); a
// developer's machine has a stand-in (`local-domains.ts`).
import type { Observation } from '../domain/connection.ts';

/** The name below the domain that holds the TXT record. */
const OWNERSHIP_LABEL = '_storebuilder';
const OWNERSHIP_VALUE = 'storebuilder-verification=';

/** The TXT record that proves ownership of `hostname`. */
export function ownershipRecord(hostname: string, token: string): { name: string; value: string } {
  return { name: `${OWNERSHIP_LABEL}.${hostname}`, value: `${OWNERSHIP_VALUE}${token}` };
}

/** Where a merchant's domain has to lead. */
export interface EdgeAddress {
  /** For a CNAME record: any name below a domain. */
  readonly hostname: string;
  /** For A and AAAA records: a domain itself, which can have no CNAME. */
  readonly addresses: readonly string[];
}

export interface DomainProvider {
  edge(): Promise<EdgeAddress>;
  /** Whether the TXT record of `hostname` holds `token`. */
  ownership(hostname: string, token: string): Promise<Observation['ownership']>;
  /**
   * Whether `hostname` leads to the edge and has a certificate there. Asking may make the edge get
   * one: ask only about hostnames whose owner is proven.
   */
  inspect(hostname: string): Promise<NonNullable<Observation['edge']>>;
}
