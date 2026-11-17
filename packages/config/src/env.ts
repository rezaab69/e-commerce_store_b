// Environment-schema helpers (engineering standards §4.2: configuration is read once at start
// from a validated environment schema). Platform-neutral: the caller passes the source, which is
// `process.env`, a parsed `.env` file, or `import.meta.env`.
import { z } from 'zod';

/** Raw environment variables, as strings. */
export type EnvSource = Readonly<Record<string, string | undefined>>;

/** One invalid variable. `variable` is `*` for a rule that spans several variables. */
export interface EnvIssue {
  readonly variable: string;
  readonly message: string;
}

/** The environment does not satisfy the schema; the process must refuse to start. */
export class EnvValidationError extends Error {
  override name = 'EnvValidationError';
  readonly issues: readonly EnvIssue[];

  constructor(issues: readonly EnvIssue[]) {
    super(
      [
        'Invalid environment configuration:',
        ...issues.map((issue) => `  ${issue.variable}: ${issue.message}`),
      ].join('\n'),
    );
    this.issues = Object.freeze([...issues]);
  }
}

type ZodIssue = z.ZodError['issues'][number];

/**
 * Validates the variables a schema declares and returns them typed and deeply frozen.
 *
 * - Only declared variables are read; everything else in the source is ignored.
 * - An empty value counts as unset, which is what a `NAME=` line in a `.env` file means.
 * - Every problem is reported at once. Messages never repeat a value, because values can be
 *   secrets.
 *
 * @throws {EnvValidationError} when any variable is missing or invalid.
 */
export function validateEnv<Schema extends z.ZodObject>(
  schema: Schema,
  source: EnvSource,
): Readonly<z.output<Schema>> {
  const input: Record<string, string> = {};
  for (const name of Object.keys(schema.shape)) {
    const value = source[name];
    if (value !== undefined && value !== '') input[name] = value;
  }
  const result = schema.safeParse(input);
  if (!result.success) throw new EnvValidationError(toIssues(result.error.issues, input));
  return deepFreeze(result.data);
}

function toIssues(
  issues: readonly ZodIssue[],
  input: Readonly<Record<string, string>>,
): EnvIssue[] {
  const seen = new Set<string>();
  const result: EnvIssue[] = [];
  for (const issue of issues) {
    const converted = toIssue(issue, input);
    const key = `${converted.variable}\u0000${converted.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(converted);
    }
  }
  return result.sort((a, b) => (a.variable < b.variable ? -1 : a.variable > b.variable ? 1 : 0));
}

function toIssue(issue: ZodIssue, input: Readonly<Record<string, string>>): EnvIssue {
  const [variable, item] = issue.path;
  if (typeof variable !== 'string') return { variable: '*', message: issue.message };
  if (issue.code === 'invalid_type' && issue.path.length === 1 && !(variable in input)) {
    return { variable, message: 'is required' };
  }
  const prefix = typeof item === 'number' ? `item ${item + 1}: ` : '';
  return { variable, message: `${prefix}${issue.message}` };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const PORT_MESSAGE = 'must be a whole number from 1 to 65535';

/** A TCP port from 1 to 65535, written as plain decimal digits. */
export function envPort(): z.ZodType<number, string> {
  return z
    .string()
    .regex(/^[1-9]\d{0,4}$/, { error: PORT_MESSAGE })
    .transform(Number)
    .pipe(z.number().max(65_535, { error: PORT_MESSAGE }));
}

export interface EnvIntegerOptions {
  readonly min: number;
  readonly max: number;
}

/** A whole number from `min` to `max`, written as plain decimal digits. */
export function envInteger({ min, max }: EnvIntegerOptions): z.ZodType<number, string> {
  if (!(Number.isSafeInteger(min) && Number.isSafeInteger(max) && min <= max)) {
    throw new RangeError('envInteger needs whole numbers with min <= max');
  }
  const error = `must be a whole number from ${min} to ${max}`;
  return z
    .string()
    .regex(/^(?:0|-?[1-9]\d{0,15})$/, { error })
    .transform(Number)
    .pipe(z.int().min(min, { error }).max(max, { error }));
}

export interface EnvUrlOptions {
  /** Allowed schemes without `://`, for example `['postgres', 'postgresql']`. */
  readonly protocols: readonly string[];
}

/** An absolute URL with a host and one of the given schemes, returned unchanged. */
export function envUrl({ protocols }: EnvUrlOptions): z.ZodType<string, string> {
  if (protocols.length === 0) throw new RangeError('envUrl needs at least one protocol');
  const error = `must be a URL starting with ${protocols.map((p) => `${p}://`).join(' or ')}`;
  const protocol = new RegExp(`^(?:${protocols.map((p) => RegExp.escape(p)).join('|')})$`);
  return z.url({ protocol, hostname: /./, error });
}

/** A comma-separated list. Items are trimmed and empty items dropped. */
export function envList(): z.ZodType<readonly string[], string>;
/** A comma-separated list whose items each satisfy `item`. */
export function envList<T>(item: z.ZodType<T, string>): z.ZodType<readonly T[], string>;
export function envList(
  item: z.ZodType<unknown, string> = z.string(),
): z.ZodType<readonly unknown[], string> {
  return z
    .string()
    .transform((value) =>
      value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== ''),
    )
    .pipe(z.array(item));
}

export interface EnvSecretOptions {
  readonly minLength: number;
}

/** A secret such as a password or an API key, with a minimum length. */
export function envSecret({ minLength }: EnvSecretOptions): z.ZodType<string, string> {
  return z.string().min(minLength, { error: `must be at least ${minLength} characters` });
}

export interface EnvHexOptions {
  readonly minBytes: number;
}

/** Hexadecimal key material of at least `minBytes` bytes. */
export function envHex({ minBytes }: EnvHexOptions): z.ZodType<string, string> {
  const error = `must be hexadecimal, at least ${minBytes} bytes (${minBytes * 2} digits)`;
  return z
    .string()
    .regex(/^(?:[0-9a-f]{2})+$/i, { error })
    .min(minBytes * 2, { error });
}
