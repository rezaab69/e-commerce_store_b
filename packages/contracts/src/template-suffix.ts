// Which alternate template a resource is shown with (THM-010; storefront §5).
import { z } from 'zod';

/** The part of an alternate template's key after its type: `wide` of `page.wide` (storefront §5). */
export const TEMPLATE_SUFFIX_PATTERN = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

export const TemplateSuffix = z
  .string()
  .max(40)
  .regex(TEMPLATE_SUFFIX_PATTERN)
  .meta({
    description:
      'The alternate template it is shown with, such as `wide` for `page.wide`. A theme without ' +
      'that template shows its usual one.',
  });
