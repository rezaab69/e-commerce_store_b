// The platform's own edge as `DomainProvider` (ADR-023; infrastructure §5): Caddy answers for any
// hostname that leads to it, and gets its certificate on the first visit when the storefront says
// that a store is there. So nothing is registered anywhere: the domain's DNS records are read, and
// the edge is asked for the hostname over TLS as a browser would, which also makes it get the
// certificate before the first shopper comes.
//
// The connection goes to the edge's own address, never to where the merchant's DNS leads.
import { Resolver } from 'node:dns/promises';
import { connect } from 'node:tls';

import type { DomainProvider, EdgeAddress } from '../application/domain-provider.ts';
import { ownershipRecord } from '../application/domain-provider.ts';
import type { Observation } from '../domain/connection.ts';

type EdgeState = NonNullable<Observation['edge']>;

/** The part of Node's resolver used here. */
export type DnsQueries = Pick<Resolver, 'resolveTxt' | 'resolve4' | 'resolve6'>;

/** Asks `address` for the certificate of `hostname`; whether a browser would accept it. */
export type CertificateProbe = (
  address: string,
  hostname: string,
) => Promise<EdgeState['certificate']>;

const DNS_TIMEOUT_MS = 4_000;
const DNS_TRIES = 2;
/** The edge answers once it has the certificate: the authority takes some seconds. */
const PROBE_TIMEOUT_MS = 30_000;

/** DNS answers that say there is no such record, unlike an answer that did not come. */
const NO_RECORD = new Set(['ENOTFOUND', 'ENODATA']);

function codeOf(error: unknown): string {
  return error instanceof Error && 'code' in error ? String(error.code) : '';
}

/** The records of a query; none when DNS says so, `null` when it did not answer. */
async function recordsOf<T>(query: Promise<T[]>): Promise<T[] | null> {
  try {
    return await query;
  } catch (error) {
    if (NO_RECORD.has(codeOf(error))) return [];
    return null;
  }
}

const probeCertificate: CertificateProbe = (address, hostname) =>
  new Promise((resolve) => {
    const socket = connect({ host: address, port: 443, servername: hostname });
    const finish = (certificate: EdgeState['certificate']) => {
      socket.destroy();
      resolve(certificate);
    };
    socket.setTimeout(PROBE_TIMEOUT_MS, () => {
      finish('pending');
    });
    // The handshake checks the chain and the name, as a browser does.
    socket.once('secureConnect', () => {
      finish('active');
    });
    socket.once('error', () => {
      finish('failed');
    });
  });

export class EdgeDomains implements DomainProvider {
  readonly #target: string;
  readonly #dns: DnsQueries;
  readonly #probe: CertificateProbe;

  constructor(
    /** The hostname merchants' records lead to. */
    target: string,
    dns: DnsQueries = new Resolver({ timeout: DNS_TIMEOUT_MS, tries: DNS_TRIES }),
    probe: CertificateProbe = probeCertificate,
  ) {
    this.#target = target;
    this.#dns = dns;
    this.#probe = probe;
  }

  async edge(): Promise<EdgeAddress> {
    return { hostname: this.#target, addresses: (await this.#addressesOf(this.#target)) ?? [] };
  }

  async ownership(hostname: string, token: string): Promise<Observation['ownership']> {
    const { name, value } = ownershipRecord(hostname, token);
    const records = await recordsOf(this.#dns.resolveTxt(name));
    if (records === null) return 'unknown';
    // A long record comes in parts.
    const values = records.map((parts) => parts.join('').trim());
    if (values.includes(value)) return 'proven';
    return values.length === 0 ? 'missing' : 'mismatch';
  }

  async inspect(hostname: string): Promise<EdgeState> {
    const [found, own] = await Promise.all([
      this.#addressesOf(hostname),
      this.#addressesOf(this.#target),
    ]);
    const [address] = own ?? [];
    if (found === null || own === null || address === undefined) {
      return { routed: null, certificate: 'pending' };
    }
    // Every address: with one of another server left, some shoppers would end up there.
    const routed = found.length > 0 && found.every((candidate) => own.includes(candidate));
    if (!routed) return { routed, certificate: 'pending' };
    return { routed, certificate: await this.#probe(address, hostname) };
  }

  /** Every address of `hostname`, through any CNAME; `null` when DNS did not answer. */
  async #addressesOf(hostname: string): Promise<string[] | null> {
    const [v4, v6] = await Promise.all([
      recordsOf(this.#dns.resolve4(hostname)),
      recordsOf(this.#dns.resolve6(hostname)),
    ]);
    return v4 === null || v6 === null ? null : [...v4, ...v6];
  }
}
