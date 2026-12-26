import { z } from 'zod';

const Tags = z.array(z.string());

/** The tags in an announcement of the worker (`INVALIDATED_TAGS_CHANNEL`); none in anything else. */
export function tagsIn(message: string): readonly string[] {
  try {
    const parsed = Tags.safeParse(JSON.parse(message));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}
