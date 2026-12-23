import { describe, expect, it } from 'vitest';

import { runbookProblems } from './alerts.ts';

const rule = (name: string, runbook?: string) =>
  [
    `      - alert: ${name}`,
    '        expr: up == 0',
    '        annotations:',
    '          summary: Down.',
    ...(runbook === undefined ? [] : [`          runbook: ${runbook}`]),
    '',
  ].join('\n');

const read = (path: string) =>
  path === 'docs/a.md' ? "# Runbook\n\n## The provider's answer, late\n" : undefined;

describe('runbookProblems', () => {
  it('accepts an alert that leads to a section', () => {
    expect(runbookProblems(rule('A', 'docs/a.md#the-providers-answer-late'), read)).toEqual([]);
  });

  it('names alerts without a runbook, a file or a section', () => {
    const rules =
      rule('None') + rule('NoSection', 'docs/a.md#gone') + rule('NoFile', 'docs/b.md#x');

    expect(runbookProblems(rules, read)).toEqual([
      'None names no runbook and section',
      'NoSection: docs/a.md has no section #gone',
      'NoFile: docs/b.md does not exist',
    ]);
  });
});
