// A path no route serves, or a resource shoppers cannot see: the theme's 404 template, with
// status 404 (UX §8).
import type { JSX } from 'react';

import { StoreNotFound } from '../../../render/store-page.tsx';

export default async function LiveNotFound(): Promise<JSX.Element | null> {
  return StoreNotFound();
}
