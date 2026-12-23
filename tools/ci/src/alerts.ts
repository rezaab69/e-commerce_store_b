/** Every alert leads to a section of a runbook (infrastructure §9): what is wrong with a rule file. */
export function runbookProblems(
  rules: string,
  read: (path: string) => string | undefined,
): string[] {
  const problems: string[] = [];
  for (const [, name = '', body = ''] of rules.matchAll(
    /^ *- alert: *(\S+)\n((?:(?! *- (?:alert|name|record):).*(?:\n|$))*)/gm,
  )) {
    const [, path, anchor] = /^ *runbook: *([^\s#]+)#(\S+) *$/m.exec(body) ?? [];
    if (path === undefined) {
      problems.push(`${name} names no runbook and section`);
      continue;
    }
    const runbook = read(path);
    if (runbook === undefined) problems.push(`${name}: ${path} does not exist`);
    else if (!headings(runbook).includes(anchor ?? '')) {
      problems.push(`${name}: ${path} has no section #${anchor ?? ''}`);
    }
  }
  return problems;
}

/** The anchors GitHub gives the headings of a Markdown file. */
function headings(markdown: string): string[] {
  return [...markdown.matchAll(/^#{1,6} +(.+)$/gm)].map(([, title = '']) =>
    title
      .trim()
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N}\s-]/gu, '')
      .replaceAll(/\s/g, '-'),
  );
}
