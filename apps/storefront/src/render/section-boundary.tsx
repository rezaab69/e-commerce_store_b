'use client';
// The error boundary around each section (storefront §6 step 7; P3.4.3). A section whose rendering
// fails shows nothing to shoppers, and a visible placeholder in draft mode; the rest of the page
// is unaffected. The server already catches what fails in a section's own component
// (`sections.tsx`); this catches what fails deeper, in the components it renders.
import { catchError } from 'next/error';
import type { JSX } from 'react';

import { SectionPlaceholder } from './section-placeholder.tsx';

interface FallbackProps {
  readonly draft: boolean;
  readonly message: string;
}

function SectionFallback({ draft, message }: FallbackProps): JSX.Element | null {
  return draft ? <SectionPlaceholder message={message} /> : null;
}

export const SectionBoundary = catchError(SectionFallback);
