import { describe, expect, it } from 'vitest';

import { tagsIn } from './invalidated-tags.ts';

describe('the tags the worker announces', () => {
  it('are read from a JSON array, and from nothing else', () => {
    expect(tagsIn('["store:a","host:b"]')).toEqual(['store:a', 'host:b']);
    expect(['', '{', '{"a":1}', '[1]', 'null'].map(tagsIn)).toEqual([[], [], [], [], []]);
  });
});
