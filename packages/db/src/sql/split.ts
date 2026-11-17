// A small SQL scanner: enough of PostgreSQL's lexical rules to split a migration into statements
// and to normalize a statement for the migration lint. It knows single-quoted strings, quoted
// identifiers, line and (nested) block comments, and dollar-quoted strings.

const BREAKPOINT = '--> statement-breakpoint';
const DOLLAR_TAG = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/;

interface Token {
  readonly kind: 'code' | 'string' | 'comment';
  readonly text: string;
}

function* tokenize(sql: string): Generator<Token> {
  let index = 0;
  let code = '';
  const flush = function* (): Generator<Token> {
    if (code !== '') yield { kind: 'code', text: code };
    code = '';
  };
  while (index < sql.length) {
    const rest = sql.slice(index);
    const char = sql.charAt(index);
    let end = -1;
    let kind: Token['kind'] = 'string';
    if (char === "'" || char === '"') {
      end = index + 1;
      while (end < sql.length) {
        if (sql.charAt(end) === char) {
          if (sql.charAt(end + 1) === char) end += 2;
          else break;
        } else end += 1;
      }
      end += 1;
    } else if (rest.startsWith('--')) {
      kind = 'comment';
      const newline = sql.indexOf('\n', index);
      end = newline === -1 ? sql.length : newline;
    } else if (rest.startsWith('/*')) {
      kind = 'comment';
      let depth = 0;
      end = index;
      do {
        if (sql.startsWith('/*', end)) {
          depth += 1;
          end += 2;
        } else if (sql.startsWith('*/', end)) {
          depth -= 1;
          end += 2;
        } else end += 1;
      } while (depth > 0 && end < sql.length);
    } else if (char === '$') {
      const tag = DOLLAR_TAG.exec(rest)?.[0];
      if (tag !== undefined && !/[A-Za-z0-9_]/.test(sql.charAt(index - 1))) {
        const close = sql.indexOf(tag, index + tag.length);
        end = close === -1 ? sql.length : close + tag.length;
      }
    }
    if (end === -1) {
      code += char;
      index += 1;
    } else {
      yield* flush();
      yield { kind, text: sql.slice(index, Math.min(end, sql.length)) };
      index = Math.min(end, sql.length);
    }
  }
  yield* flush();
}

/**
 * The statements of `sql`, split at `;` and at drizzle-kit's `--> statement-breakpoint` markers,
 * each trimmed and without its `;`. Chunks holding only comments are dropped.
 */
export function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let hasCode = false;
  const finish = (): void => {
    if (hasCode) statements.push(current.trim());
    current = '';
    hasCode = false;
  };
  for (const token of tokenize(sql)) {
    if (token.kind === 'comment' && token.text.startsWith(BREAKPOINT)) {
      finish();
    } else if (token.kind === 'code') {
      for (const char of token.text) {
        if (char === ';') finish();
        else {
          current += char;
          if (char.trim() !== '') hasCode = true;
        }
      }
    } else {
      current += token.text;
      if (token.kind === 'string') hasCode = true;
    }
  }
  finish();
  return statements;
}

/** The statement without comments and with each run of whitespace outside strings as one space. */
export function normalizeStatement(statement: string): string {
  let normalized = '';
  for (const token of tokenize(statement)) {
    if (token.kind === 'string') {
      normalized += token.text;
      continue;
    }
    const text = token.kind === 'comment' ? ' ' : token.text.replace(/\s+/g, ' ');
    for (const char of text) {
      if (char !== ' ' || (normalized !== '' && !normalized.endsWith(' '))) normalized += char;
    }
  }
  return normalized.endsWith(' ') ? normalized.slice(0, -1) : normalized;
}
