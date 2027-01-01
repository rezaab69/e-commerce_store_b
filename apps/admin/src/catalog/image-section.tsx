// The one picture of a collection or an article: chosen from the media library, replaced or taken away.
import { Button } from '@sb/ui';
import { ImageIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, Collection, MeStore } from '../api.ts';
import { MediaPicker } from '../media/media-picker.tsx';
import { can } from '../shell/navigation.ts';
import { Section } from './section.tsx';

/** A picture of the library as the admin shows it. */
export type ShownImage = NonNullable<Collection['image']>;

export function ImageSection({
  api,
  store,
  image,
  editable,
  onImage,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly image: ShownImage | null;
  readonly editable: boolean;
  readonly onImage: (image: ShownImage | null) => void;
}): JSX.Element {
  const t = useTranslations('admin.collections.editor');
  const [picking, setPicking] = useState(false);
  return (
    <Section title={t('image')}>
      <span className="flex aspect-video items-center justify-center overflow-hidden rounded-md border border-border bg-surface-sunken">
        {image?.image ? (
          <img
            src={image.image.thumbnailUrl}
            alt={image.alt ?? ''}
            width={320}
            height={180}
            className="size-full object-cover"
          />
        ) : (
          <ImageIcon aria-hidden className="size-6 text-fg-muted" />
        )}
      </span>
      {editable && can(store, 'media:read') ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setPicking(true);
            }}
          >
            {image === null ? t('chooseImage') : t('replaceImage')}
          </Button>
          {image === null ? null : (
            <Button
              type="button"
              variant="danger-ghost"
              onClick={() => {
                onImage(null);
              }}
            >
              {t('removeImage')}
            </Button>
          )}
        </div>
      ) : null}
      <MediaPicker
        api={api}
        storeId={store.id}
        open={picking}
        onOpenChange={setPicking}
        multiple={false}
        title={t('chooseImage')}
        confirmLabel={() => t('useImage')}
        initialSelected={image === null ? [] : [image.id]}
        canUpload={can(store, 'media:write')}
        onConfirm={([id], known) => {
          if (id === undefined) {
            onImage(null);
            return;
          }
          // The image shown now may not be on the pages the picker loaded.
          if (id === image?.id) return;
          const chosen = known.get(id);
          if (chosen === undefined) return;
          onImage({
            id: chosen.id,
            alt: chosen.alt,
            width: chosen.width,
            height: chosen.height,
            image: chosen.image,
          });
        }}
      />
    </Section>
  );
}
