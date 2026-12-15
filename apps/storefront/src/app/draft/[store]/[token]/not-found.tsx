// A page not found in draft mode: the draft theme's 404 template.
import type { JSX } from 'react';

import { StoreNotFound } from '../../../../render/store-page.tsx';

export default async function DraftNotFound(): Promise<JSX.Element | null> {
  return StoreNotFound();
}
