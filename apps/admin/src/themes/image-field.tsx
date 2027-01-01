// An image of the media library as a value: choosing it, its alt text here, and the point of it to
// keep in sight where it is cropped (P5-WP11). Shared by the settings of a theme and the style of
// an element.
import { Button, cn, Input, Label } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import type { AdminApi, Media } from '../api.ts';
import { MediaPicker } from '../media/media-picker.tsx';

interface Point {
  readonly x: number;
  readonly y: number;
}

interface ImageValue {
  readonly mediaId: string;
  readonly alt?: string;
  readonly focalPoint?: Point;
}

const CENTER: Point = { x: 0.5, y: 0.5 };

function isImage(value: unknown): value is ImageValue {
  return typeof value === 'object' && value !== null && 'mediaId' in value;
}

const without = (image: ImageValue, member: 'alt' | 'focalPoint'): ImageValue =>
  Object.fromEntries(
    Object.entries(image).filter(([key]) => key !== member),
  ) as unknown as ImageValue;

const within = (part: number): number => Math.round(Math.min(1, Math.max(0, part)) * 100) / 100;

const STEPS: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** The picture whole, with a point on it that the pointer or the arrow keys move. */
function FocalPoint({
  url,
  point,
  disabled,
  onChange,
}: {
  readonly url: string;
  readonly point: Point;
  readonly disabled: boolean;
  readonly onChange: (point: Point) => void;
}): JSX.Element {
  const t = useTranslations('admin.themes.settingsForm');
  const format = useFormatter();
  const place = (clientX: number, clientY: number, box: DOMRect) => {
    if (box.width === 0 || box.height === 0) return;
    onChange({
      x: within((clientX - box.left) / box.width),
      y: within((clientY - box.top) / box.height),
    });
  };
  const percent = (part: number) => format.number(part, { style: 'percent' });
  const at = t('focalPointAt', { x: percent(point.x), y: percent(point.y) });
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{t('focalPoint')}</span>
      <button
        type="button"
        disabled={disabled}
        aria-label={`${t('focalPoint')}: ${at}`}
        className={cn(
          'relative w-fit max-w-full touch-none overflow-hidden rounded-md border border-border',
          !disabled && 'cursor-crosshair',
        )}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          place(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect());
        }}
        onPointerMove={(event) => {
          if (event.buttons !== 1) return;
          place(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect());
        }}
        onKeyDown={(event) => {
          const step = STEPS[event.key];
          if (step === undefined) return;
          event.preventDefault();
          const by = event.shiftKey ? 0.1 : 0.01;
          onChange({ x: within(point.x + step.x * by), y: within(point.y + step.y * by) });
        }}
      >
        <img src={url} alt="" draggable={false} className="block max-h-40 max-w-full" />
        <span
          aria-hidden
          className="pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-accent/70 shadow-md"
          // eslint-disable-next-line no-restricted-syntax -- of the picture, the same way round in every language
          style={{ left: `${String(point.x * 100)}%`, top: `${String(point.y * 100)}%` }}
        />
      </button>
      <p className="text-xs text-fg-muted">{t('focalPointHint')}</p>
    </div>
  );
}

export interface ImageFieldProps {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly value: unknown;
  readonly onChange: (value: ImageValue | null) => void;
  readonly disabled: boolean;
  readonly canUpload: boolean;
  readonly id: string;
  readonly label: string;
  /** A picture behind other things says nothing, and needs no text. */
  readonly withAlt?: boolean;
}

export function ImageField({
  api,
  storeId,
  value,
  onChange,
  disabled,
  canUpload,
  id,
  label,
  withAlt = true,
}: ImageFieldProps): JSX.Element {
  const t = useTranslations('admin.themes.settingsForm');
  const [picking, setPicking] = useState(false);
  const [known, setKnown] = useState<Media | null>(null);
  const image = isImage(value) ? value : null;
  const media = useQuery({
    queryKey: ['stores', storeId, 'media', image?.mediaId ?? ''] as const,
    queryFn: ({ signal }) =>
      api.getMedia({ params: { storeId, mediaId: image?.mediaId ?? '' } }, { signal }),
    enabled: image !== null && known?.id !== image.mediaId,
  });
  const shown = image === null ? null : known?.id === image.mediaId ? known : media.data;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-20 items-center justify-center overflow-hidden rounded-md border border-border bg-surface-sunken">
          {shown?.image ? (
            <img src={shown.image.thumbnailUrl} alt="" className="size-full object-cover" />
          ) : (
            <span className="text-xs text-fg-muted">{image === null ? t('noImage') : '…'}</span>
          )}
        </span>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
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
              disabled={disabled}
              aria-label={t('removeOf', { label })}
              onClick={() => {
                onChange(null);
              }}
            >
              {t('remove')}
            </Button>
          )}
        </div>
      </div>
      {image === null || !withAlt ? null : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-alt`}>{t('alt')}</Label>
          <Input
            id={`${id}-alt`}
            value={image.alt ?? ''}
            maxLength={512}
            disabled={disabled}
            placeholder={shown?.alt ?? ''}
            onChange={(event) => {
              const alt = event.target.value;
              // Keeps the focal point and anything else the image holds.
              const rest = without(image, 'alt');
              onChange(alt === '' ? rest : { ...rest, alt });
            }}
          />
        </div>
      )}
      {image === null || !shown?.image ? null : (
        <FocalPoint
          url={shown.image.sizes[0]?.url ?? shown.image.thumbnailUrl}
          point={image.focalPoint ?? shown.focalPoint ?? CENTER}
          disabled={disabled}
          onChange={(focalPoint) => {
            onChange({ ...without(image, 'focalPoint'), focalPoint });
          }}
        />
      )}
      <MediaPicker
        api={api}
        storeId={storeId}
        open={picking}
        onOpenChange={setPicking}
        multiple={false}
        title={t('chooseImage')}
        confirmLabel={() => t('useImage')}
        initialSelected={image === null ? [] : [image.mediaId]}
        canUpload={canUpload}
        onConfirm={([mediaId], chosen) => {
          setPicking(false);
          if (mediaId === undefined || mediaId === image?.mediaId) return;
          setKnown(chosen.get(mediaId) ?? null);
          onChange({ mediaId });
        }}
      />
    </div>
  );
}
