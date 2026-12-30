import { describe, expect, it } from 'vitest';

import * as code from './index.ts';
import type * as declared from './tool.d.ts';

describe('the types of the package', () => {
  it('are those of its code, for everything it gives', () => {
    // The compiler compares each of them; a name in only one of the two fails here.
    const tool: typeof declared = code;

    expect(Object.keys(tool).sort()).toEqual([
      'STARTER',
      'createTheme',
      'readThemeFolder',
      'run',
      'startDev',
    ]);
  });
});
