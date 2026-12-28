// The one fetcher for requests to addresses a user supplied (security §6.5; P2-WP7): images
// imported by URL, and webhooks (P8-WP2). It takes only `https` (and `http` when
// the caller allows it) on the scheme's standard port, without credentials in the URL; resolves
// the name and refuses it when any of its addresses is not public; connects to the address it
// checked, so DNS cannot change between the check and the connection; checks every redirect the
// same way, up to a limit; and limits the size of the answer and the time it takes. Node's own
// `http` and `https` do the work: no request ever goes through another agent.
import { lookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

export type OutboundRefusal =
  | 'invalid_url'
  | 'scheme'
  | 'port'
  | 'credentials'
  | 'address'
  | 'unresolved'
  | 'redirects'
  | 'status'
  | 'too_large'
  | 'timeout'
  | 'network';

/** A request the fetcher refused or could not complete; `reason` says which, never the address. */
export class OutboundRefused extends Error {
  readonly reason: OutboundRefusal;

  constructor(reason: OutboundRefusal, message: string) {
    super(message);
    this.name = 'OutboundRefused';
    this.reason = reason;
  }
}

// Everything that is not a public unicast address: IANA's special-purpose registries, with the
// IPv6 forms that carry an IPv4 address (mapped, NAT64, 6to4, Teredo) refused whole.
const IPV4_REFUSED: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
const IPV6_REFUSED: readonly (readonly [string, number])[] = [
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
];

const refused = new BlockList();
for (const [network, prefix] of IPV4_REFUSED) refused.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of IPV6_REFUSED) refused.addSubnet(network, prefix, 'ipv6');
/** IPv6 global unicast; everything else of IPv6 (loopback, mapped, unique local, link-local…). */
const globalUnicast = new BlockList();
globalUnicast.addSubnet('2000::', 3, 'ipv6');

/** Whether `address`, an IP address, is public unicast: one an outbound request may reach. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !refused.check(address, 'ipv4');
  if (family === 6) return globalUnicast.check(address, 'ipv6') && !refused.check(address, 'ipv6');
  return false;
}

/** The addresses of a host name. */
export type Resolve = (hostname: string) => Promise<readonly string[]>;

async function resolveWithDns(hostname: string): Promise<readonly string[]> {
  const answers = await lookup(hostname, { all: true, order: 'verbatim' });
  return answers.map(({ address }) => address);
}

export interface OutboundFetcherSettings {
  /** How names are resolved; DNS by default. */
  readonly resolve?: Resolve;
  /** Which addresses may be reached; public unicast by default. Tests widen it, never the API. */
  readonly isAllowedAddress?: (address: string) => boolean;
  /** The port each scheme may use; its standard one by default. */
  readonly ports?: { readonly http: number; readonly https: number };
  /** How many redirects a request may follow. */
  readonly maxRedirects?: number;
  /** Whether `post` takes `http` too. Tests have no certificate; the platform never sets it. */
  readonly plainPosts?: boolean;
}

export interface OutboundFetchOptions {
  /** The largest body taken, in bytes. */
  readonly maxBytes: number;
  /** Whether `http` is allowed besides `https` (image import only). */
  readonly allowHttp?: boolean;
  /** The time for the whole request, redirects included. */
  readonly timeoutMs?: number;
  /** The `accept` header. */
  readonly accept?: string;
}

export interface OutboundPost {
  readonly body: string;
  /** Besides the length and the platform's own `user-agent`. */
  readonly headers: Readonly<Record<string, string>>;
  /** The time until the answer's status is there, the lookup of the name included. */
  readonly timeoutMs: number;
}

export interface OutboundResponse {
  /** Where the body came from, after redirects. */
  readonly url: string;
  readonly status: number;
  readonly contentType: string | null;
  readonly bytes: Uint8Array;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export class OutboundFetcher {
  readonly #resolve: Resolve;
  readonly #isAllowedAddress: (address: string) => boolean;
  readonly #ports: { readonly http: number; readonly https: number };
  readonly #maxRedirects: number;
  readonly #plainPosts: boolean;

  constructor(settings: OutboundFetcherSettings = {}) {
    this.#resolve = settings.resolve ?? resolveWithDns;
    this.#isAllowedAddress = settings.isAllowedAddress ?? isPublicAddress;
    this.#ports = settings.ports ?? { http: 80, https: 443 };
    this.#maxRedirects = settings.maxRedirects ?? 5;
    this.#plainPosts = settings.plainPosts ?? false;
  }

  /**
   * GETs `url` and returns a successful answer's body.
   *
   * @throws {OutboundRefused} when the URL, an address, a redirect or the answer is refused.
   */
  async fetch(url: string, options: OutboundFetchOptions): Promise<OutboundResponse> {
    const signal = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    let target = this.checkUrl(url, options);
    for (let redirects = 0; ; redirects += 1) {
      const address = await this.#checkedAddress(target.hostname);
      const response = await this.#send(target, address, signal, {
        method: 'GET',
        headers: { accept: options.accept ?? '*/*', 'accept-encoding': 'identity' },
      });
      const location = response.headers.location;
      if (!REDIRECTS.has(response.statusCode ?? 0) || location === undefined) {
        return await this.#body(target, response, options);
      }
      response.resume();
      if (redirects >= this.#maxRedirects) {
        throw new OutboundRefused('redirects', 'Too many redirects');
      }
      target = this.checkUrl(new URL(location, target).href, options);
    }
  }

  /**
   * POSTs to `url`, which must be `https`, and returns the status of the answer, whatever it is.
   * The answer's body is not read, and a redirect is not followed: it is an answer like another.
   *
   * @throws {OutboundRefused} when the URL or an address is refused, or no answer comes in time.
   */
  async post(url: string, { body, headers, timeoutMs }: OutboundPost): Promise<number> {
    const signal = AbortSignal.timeout(timeoutMs);
    const target = this.checkUrl(url, { allowHttp: this.#plainPosts });
    const address = await inTime(this.#checkedAddress(target.hostname), signal);
    const content = Buffer.from(body, 'utf8');
    const response = await this.#send(
      target,
      address,
      signal,
      { method: 'POST', headers: { ...headers, 'content-length': String(content.length) } },
      content,
    );
    const status = response.statusCode ?? 0;
    // Whatever goes wrong with the rest of the answer, or the connection's end, is nobody's concern.
    response.on('error', () => undefined);
    response.destroy();
    return status;
  }

  /**
   * What can be said of `url` without looking its name up: its scheme, port, credentials and, when
   * its host is an address, whether that is public. A request checks again, with the name's
   * addresses.
   *
   * @throws {OutboundRefused} when the URL is refused.
   */
  checkUrl(text: string, options: Pick<OutboundFetchOptions, 'allowHttp'> = {}): URL {
    if (!URL.canParse(text)) throw new OutboundRefused('invalid_url', 'Not a URL');
    const url = new URL(text);
    const scheme = url.protocol === 'https:' ? 'https' : url.protocol === 'http:' ? 'http' : null;
    if (scheme === null || (scheme === 'http' && options.allowHttp !== true)) {
      throw new OutboundRefused('scheme', `The scheme ${url.protocol} is not allowed`);
    }
    const port = url.port === '' ? (scheme === 'https' ? 443 : 80) : Number(url.port);
    if (port !== this.#ports[scheme]) throw new OutboundRefused('port', 'Not the standard port');
    if (url.username !== '' || url.password !== '') {
      throw new OutboundRefused('credentials', 'Credentials in the URL are not allowed');
    }
    // The URL parser writes every IPv4 form (decimal, octal, hexadecimal) as dotted decimal.
    const literal = url.hostname.replace(/^\[(?<inner>.*)\]$/u, '$<inner>');
    if (isIP(literal) !== 0 && !this.#isAllowedAddress(literal)) {
      throw new OutboundRefused('address', 'The address is not public');
    }
    return url;
  }

  async #checkedAddress(hostname: string): Promise<string> {
    const literal = hostname.replace(/^\[(?<inner>.*)\]$/u, '$<inner>');
    let addresses: readonly string[];
    if (isIP(literal) === 0) {
      try {
        addresses = await this.#resolve(hostname);
      } catch {
        throw new OutboundRefused('unresolved', 'The name does not resolve');
      }
    } else {
      addresses = [literal];
    }
    const [first] = addresses;
    if (first === undefined) throw new OutboundRefused('unresolved', 'The name does not resolve');
    // Any address that is not allowed refuses the name: a client could be given either one.
    if (!addresses.every((address) => this.#isAllowedAddress(address))) {
      throw new OutboundRefused('address', 'The name resolves to an address that is not public');
    }
    return first;
  }

  #send(
    url: URL,
    address: string,
    signal: AbortSignal,
    request: { readonly method: string; readonly headers: Readonly<Record<string, string>> },
    content?: Buffer,
  ): Promise<IncomingMessage> {
    const family = isIP(address);
    // The connection goes to the checked address, whatever the name resolves to by now.
    const pinned: LookupFunction = (_hostname, lookupOptions, callback) => {
      if (lookupOptions.all === true) callback(null, [{ address, family }]);
      else callback(null, address, family);
    };
    const requestOptions: RequestOptions = {
      method: request.method,
      lookup: pinned,
      agent: false,
      signal,
      headers: { ...request.headers, 'user-agent': 'StoreBuilder-Fetcher/1' },
    };
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    return new Promise((resolve, reject) => {
      const outgoing = send(url, requestOptions, resolve);
      outgoing.on('error', (error) => {
        reject(refusalOf(error, signal));
      });
      outgoing.end(content);
    });
  }

  #body(
    url: URL,
    response: IncomingMessage,
    options: OutboundFetchOptions,
  ): Promise<OutboundResponse> {
    const status = response.statusCode ?? 0;
    if (status < 200 || status > 299) {
      response.resume();
      return Promise.reject(new OutboundRefused('status', `The answer was ${String(status)}`));
    }
    const declared = Number(response.headers['content-length'] ?? Number.NaN);
    if (declared > options.maxBytes) {
      response.destroy();
      return Promise.reject(new OutboundRefused('too_large', 'The answer is too large'));
    }
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > options.maxBytes) {
          response.destroy(new OutboundRefused('too_large', 'The answer is too large'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('error', (error) => {
        reject(refusalOf(error, null));
      });
      response.on('end', () => {
        resolve({
          url: url.href,
          status,
          contentType: response.headers['content-type'] ?? null,
          bytes: new Uint8Array(Buffer.concat(chunks)),
        });
      });
    });
  }
}

/** `work`, or a refusal once the time is over: a lookup cannot be cancelled. */
async function inTime<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let stop: () => void = () => undefined;
  const over = new Promise<never>((_resolve, reject) => {
    stop = () => {
      reject(new OutboundRefused('timeout', 'The request took too long'));
    };
    signal.addEventListener('abort', stop, { once: true });
  });
  try {
    return await Promise.race([work, over]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

function refusalOf(error: unknown, signal: AbortSignal | null): OutboundRefused {
  if (error instanceof OutboundRefused) return error;
  if (signal?.aborted === true || (error instanceof Error && error.name === 'AbortError')) {
    return new OutboundRefused('timeout', 'The request took too long');
  }
  return new OutboundRefused('network', 'The request failed');
}
