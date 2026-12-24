// How large the preview's page is, and how it is scaled into its pane (P5.1.6).

export const DEVICES = ['desktop', 'tablet', 'mobile'] as const;
export type Device = (typeof DEVICES)[number];

/** The page's width by device, in CSS pixels; a desktop page is at least this wide. */
const WIDTHS: Readonly<Record<Device, number>> = { desktop: 1_280, tablet: 768, mobile: 375 };

/** `fit` scales a page wider than the pane down to it, and none up. */
export const ZOOMS = ['fit', '50', '75', '100'] as const;
export type Zoom = (typeof ZOOMS)[number];

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface FrameLayout {
  /** The page's own size. */
  readonly page: Size;
  readonly scale: number;
  /** What it takes up in the pane. */
  readonly shown: Size;
}

export function frameLayout(pane: Size, device: Device, zoom: Zoom): FrameLayout {
  const width = device === 'desktop' ? Math.max(WIDTHS.desktop, pane.width) : WIDTHS[device];
  // A pane not measured yet has no width to fit.
  const fitting = pane.width > 0 ? Math.min(1, pane.width / width) : 1;
  const scale = zoom === 'fit' ? fitting : Number(zoom) / 100;
  return {
    page: { width, height: pane.height / scale },
    scale,
    shown: { width: width * scale, height: pane.height },
  };
}
