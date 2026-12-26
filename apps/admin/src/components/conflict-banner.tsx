// "Someone else changed this" (UX §5 "Save conflicts"): never a silent overwrite, whichever record it
// is. The words are the record's own.
import { Banner, Button } from '@sb/ui';
import type { JSX } from 'react';

export interface ConflictBannerProps {
  readonly texts: {
    readonly title: string;
    readonly description: string;
    readonly reload: string;
    readonly overwrite: string;
  };
  readonly onReload: () => void;
  readonly onOverwrite: () => void;
}

export function ConflictBanner({ texts, onReload, onOverwrite }: ConflictBannerProps): JSX.Element {
  return (
    <Banner
      tone="warning"
      title={texts.title}
      description={texts.description}
      action={
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onReload}>
            {texts.reload}
          </Button>
          <Button onClick={onOverwrite}>{texts.overwrite}</Button>
        </div>
      }
    />
  );
}
