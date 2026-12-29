import { describe, expect, it } from 'vitest';

import { compareFiles } from './theme-reviews.ts';

describe('compareFiles', () => {
  it('shows a first version as added, in the order of the paths', () => {
    expect(compareFiles({ 'src/b.ts': 'b', 'src/a.ts': 'a' }, null)).toEqual({
      files: [
        { path: 'src/a.ts', text: 'a', change: 'added' },
        { path: 'src/b.ts', text: 'b', change: 'added' },
      ],
      removedFiles: [],
    });
  });

  it('says what an update changed, added and took away', () => {
    const before = { 'src/a.ts': 'a', 'src/b.ts': 'b', 'src/z.ts': 'z' };
    const { files, removedFiles } = compareFiles(
      { 'src/a.ts': 'a', 'src/b.ts': 'other', constructor: 'c' },
      before,
    );

    expect(files.map(({ change, path }) => [path, change])).toEqual([
      ['constructor', 'added'],
      ['src/a.ts', 'same'],
      ['src/b.ts', 'changed'],
    ]);
    expect(removedFiles).toEqual(['src/z.ts']);
  });
});
