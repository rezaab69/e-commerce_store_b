// What both clients share: sending, retrying what is safe to repeat, and saying what went wrong.
// It uses nothing but `fetch`, so it runs in Node.js, browsers, workers and other runtimes.

/** What is known of an operation at run time. */
export interface OperationInfo {
  readonly method: string;
  readonly path: string;
  /** It takes an `Idempotency-Key`. */
  readonly idempotent?: true;
}

export interface CallOptions {
  /** Cancels the call, its retries included. */
  readonly signal?: AbortSignal;
}

type Arguments<Request> = object extends Request
  ? [request?: Request, options?: CallOptions]
  : [request: Request, options?: CallOptions];

/** A method for each operation, named after it. */
export type Client<Operations> = {
  readonly [Name in keyof Operations]: Operations[Name] extends {
    readonly request: infer Request;
    readonly response: infer Response;
  }
    ? (...args: Arguments<Request>) => Promise<Response>
    : never;
};

/** An operation that will stop working, as an answer announced it. */
export interface DeprecationWarning {
  readonly operation: string;
  /** When it stops working. */
  readonly sunset: Date | null;
}

export interface ClientOptions {
  /** Where the API is, such as `https://api.example.com`. */
  readonly baseUrl: string;
  /** Another `fetch`, for a proxy or a test. */
  readonly fetch?: typeof fetch;
  /** How often a call that is safe to repeat is sent again; 2 unless given. */
  readonly maxRetries?: number;
  /** How long one attempt may take, in milliseconds; 30 seconds unless given. */
  readonly timeoutMs?: number;
  /** Told once of each deprecated operation that is called; writes a warning unless given. */
  readonly onDeprecated?: (warning: DeprecationWarning) => void;
}

/** What a client adds to the options: its credential, and the parameters it fills in. */
interface Setup {
  readonly headers: Readonly<Record<string, string>>;
  readonly params: Readonly<Record<string, string>>;
}

/** The body of an answer that is not a success (RFC 9457). */
export interface ProblemBody {
  readonly status: number;
  readonly title: string;
  readonly detail?: string;
  /** Stable, to decide by: such as `not_found`, `validation_error` or `rate_limited`. */
  readonly code: string;
  readonly requestId?: string;
  readonly errors?: readonly {
    readonly path: string;
    readonly code: string;
    readonly message: string;
  }[];
  readonly meta?: Readonly<Record<string, string | number | boolean>>;
}

/** A call that was not answered with success. */
export class StoreApiError extends Error {
  override readonly name = 'StoreApiError';
  readonly operation: string;
  /** `null` when no answer arrived. */
  readonly status: number | null;
  /** The code of the problem, such as `not_found`; `null` when the answer had none. */
  readonly code: string | null;
  readonly problem: ProblemBody | null;
  /** Names the request to support. */
  readonly requestId: string | null;

  constructor(
    operation: string,
    answer: {
      readonly status: number | null;
      readonly problem?: ProblemBody | null;
      readonly requestId?: string | null;
      readonly cause?: unknown;
    },
  ) {
    const { status, problem = null, requestId = null, cause } = answer;
    const what =
      problem?.detail ?? problem?.title ?? (status === null ? 'No answer' : 'No details');
    super(
      `${operation}: ${what} (${status === null ? 'network' : `HTTP ${String(status)}`})`,
      cause === undefined ? undefined : { cause },
    );
    this.operation = operation;
    this.status = status;
    this.code = problem?.code ?? null;
    this.problem = problem;
    this.requestId = requestId;
  }
}

/** The parts a request may have, whichever the operation. */
interface RawRequest {
  readonly params?: Readonly<Record<string, string>>;
  readonly query?: Readonly<Record<string, unknown>>;
  readonly body?: unknown;
  readonly expectedVersion?: number;
  readonly idempotencyKey?: string;
  readonly cartToken?: string;
  readonly customerToken?: string;
}

const RETRY_BASE_MS = 500;
const RETRY_MAX_MS = 30_000;
const TIMEOUT_MS = 30_000;
/** Answers of something in front of the API, or of an API that is starting or stopping. */
const PASSING = new Set([502, 503, 504]);

/** A client with a method for each of `operations`. */
export function createClient<Operations extends object>(
  operations: Readonly<Record<keyof Operations & string, OperationInfo>>,
  options: ClientOptions,
  setup: Setup,
): Client<Operations> {
  const send = sender(options, setup);
  const methods = Object.entries<OperationInfo>(operations).map(([name, info]) => [
    name,
    (request?: RawRequest, call?: CallOptions) => send(name, info, request ?? {}, call ?? {}),
  ]);
  // Verified boundary: the generated table and the generated types name the same operations.
  return Object.freeze(Object.fromEntries(methods)) as Client<Operations>;
}

function baseOf(baseUrl: string): string {
  const url = new URL(baseUrl);
  const isLocal = /^(?:localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/.test(url.hostname);
  // A credential in the clear is a credential given away.
  if (url.protocol !== 'https:' && !isLocal)
    throw new TypeError('baseUrl must begin with https://');
  return url.href.replace(/\/$/, '');
}

function sender(options: ClientOptions, setup: Setup) {
  const base = baseOf(options.baseUrl);
  const maxRetries = options.maxRetries ?? 2;
  const warned = new Set<string>();
  const onDeprecated =
    options.onDeprecated ??
    (({ operation, sunset }: DeprecationWarning) => {
      const end =
        sunset === null ? '' : ` It stops working on ${sunset.toISOString().slice(0, 10)}.`;
      // eslint-disable-next-line no-console -- how a library tells the developer who uses it; `onDeprecated` replaces it
      console.warn(`The API operation ${operation} is deprecated.${end}`);
    });

  return async (
    name: string,
    info: OperationInfo,
    request: RawRequest,
    { signal }: CallOptions,
  ): Promise<unknown> => {
    const url = `${base}${pathOf(name, info.path, { ...request.params, ...setup.params })}${queryOf(request.query)}`;
    // eslint-disable-next-line no-restricted-syntax -- this package runs in other people's programs, and its callers give a key of their own to choose it
    const key = info.idempotent === true ? (request.idempotencyKey ?? crypto.randomUUID()) : null;
    const headers = headersOf(request, key, setup.headers);
    const body = request.body === undefined ? null : JSON.stringify(request.body);
    // A read, or a change the API knows again by its key, can be sent twice without harm.
    const repeatable = info.method === 'GET' || key !== null;

    for (let attempt = 0; ; attempt += 1) {
      const isLast = attempt >= maxRetries;
      const timeout = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS);
      let response: Response;
      let text: string;
      try {
        response = await (options.fetch ?? fetch)(url, {
          method: info.method,
          headers,
          body,
          signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
        });
        text = await response.text();
      } catch (error) {
        signal?.throwIfAborted();
        if (isLast || !repeatable) throw new StoreApiError(name, { status: null, cause: error });
        await pause(delayOf(attempt, null), signal);
        continue;
      }
      if (response.headers.has('deprecation') && !warned.has(name)) {
        warned.add(name);
        const sunset = new Date(response.headers.get('sunset') ?? Number.NaN);
        onDeprecated({ operation: name, sunset: Number.isNaN(sunset.getTime()) ? null : sunset });
      }
      if (response.ok) return text === '' ? undefined : bodyOf(name, response, text);
      // Over the limit, nothing was done: that can always be sent again.
      const isPassing = response.status === 429 || (repeatable && PASSING.has(response.status));
      if (isLast || !isPassing) throw errorOf(name, response, text);
      await pause(delayOf(attempt, response.headers.get('retry-after')), signal);
    }
  };
}

function pathOf(name: string, path: string, params: Readonly<Record<string, string>>): string {
  return path.replaceAll(/\{(\w+)\}/g, (_, parameter: string) => {
    const value = params[parameter];
    // An empty part would address another operation.
    if (value === undefined || value === '' || value === '.' || value === '..') {
      throw new TypeError(`${name} needs params.${parameter}`);
    }
    return encodeURIComponent(value);
  });
}

function queryOf(query: Readonly<Record<string, unknown>> = {}): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined) continue;
    for (const one of Array.isArray(value) ? (value as unknown[]) : [value]) {
      search.append(name, String(one));
    }
  }
  return search.size === 0 ? '' : `?${search.toString()}`;
}

function headersOf(
  request: RawRequest,
  idempotencyKey: string | null,
  own: Readonly<Record<string, string>>,
): Record<string, string> {
  const { body, expectedVersion, cartToken, customerToken } = request;
  return {
    accept: 'application/json, application/problem+json',
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    ...(expectedVersion === undefined ? {} : { 'if-match': `"${String(expectedVersion)}"` }),
    ...(idempotencyKey === null ? {} : { 'idempotency-key': idempotencyKey }),
    ...(cartToken === undefined ? {} : { 'x-cart-token': cartToken }),
    ...(customerToken === undefined ? {} : { 'x-customer-token': customerToken }),
    ...own,
  };
}

function bodyOf(name: string, response: Response, text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    throw new StoreApiError(name, { status: response.status, cause });
  }
}

function errorOf(name: string, response: Response, text: string): StoreApiError {
  const requestId = response.headers.get('x-request-id');
  let problem: ProblemBody | null = null;
  // Something in front of the API may answer with a page of its own.
  if (response.headers.get('content-type')?.startsWith('application/problem+json') === true) {
    problem = bodyOf(name, response, text) as ProblemBody;
  }
  return new StoreApiError(name, { status: response.status, problem, requestId });
}

/** What the API asks for; without it, longer each time and never the same for all clients. */
function delayOf(attempt: number, retryAfter: string | null): number {
  const seconds = Number(retryAfter ?? Number.NaN);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1_000, RETRY_MAX_MS);
  // eslint-disable-next-line no-restricted-syntax -- spreads the clients out; nothing depends on the value
  return Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS) * (0.5 + Math.random() / 2); // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator
}

function pause(milliseconds: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, milliseconds);
    signal?.addEventListener('abort', stop, { once: true });
  });
}
