import { describe, expect, it } from 'vitest';

import { normalizeStatement, splitStatements } from './split.ts';

describe('splitStatements', () => {
  it('splits at semicolons and drops empty statements', () => {
    expect(splitStatements('select 1;\n\nselect 2;;\n')).toEqual(['select 1', 'select 2']);
  });

  it("splits at drizzle-kit's statement breakpoints", () => {
    const sql =
      'CREATE TABLE "a" ("id" uuid);\n--> statement-breakpoint\nCREATE INDEX "i" ON "a" ("id");';

    expect(splitStatements(sql)).toEqual([
      'CREATE TABLE "a" ("id" uuid)',
      'CREATE INDEX "i" ON "a" ("id")',
    ]);
  });

  it('keeps semicolons inside strings, identifiers, comments and dollar-quoted bodies', () => {
    const sql = [
      "insert into t values ('a;b', 'it''s; fine');",
      'select "odd;name" from t; -- trailing; comment',
      '/* block; /* nested; */ still comment */ select 3;',
      'create function f() returns int language sql as $body$ select 1; select 2; $body$;',
      'do $$ begin perform 1; end $$;',
    ].join('\n');

    expect(splitStatements(sql)).toEqual([
      "insert into t values ('a;b', 'it''s; fine')",
      'select "odd;name" from t',
      '-- trailing; comment\n/* block; /* nested; */ still comment */ select 3',
      'create function f() returns int language sql as $body$ select 1; select 2; $body$',
      'do $$ begin perform 1; end $$',
    ]);
  });

  it('drops chunks that hold only comments', () => {
    expect(splitStatements('-- only a comment\n/* and this */\n')).toEqual([]);
  });

  it('keeps a last statement without a semicolon', () => {
    expect(splitStatements('select 1;\nselect 2')).toEqual(['select 1', 'select 2']);
  });

  it('treats a dollar sign that opens no quote as plain text', () => {
    expect(splitStatements('select $1, a$b from t;')).toEqual(['select $1, a$b from t']);
  });
});

describe('normalizeStatement', () => {
  it('removes comments and collapses whitespace, but not inside strings', () => {
    expect(
      normalizeStatement(
        '-- header\nCREATE   TABLE "t" (\n\t"c" text DEFAULT \' a  b \'/* x */\n)',
      ),
    ).toBe('CREATE TABLE "t" ( "c" text DEFAULT \' a  b \' )');
  });
});
