// Where something dragged over the preview would go (P5-WP11): beside the nearest section of a
// template that takes it, or beside the nearest block of a section that does.
import type { DropPlace, EditorMessage, PreviewTarget } from '@sb/contracts/editor-bridge';

export type DragInto = Extract<EditorMessage, { readonly type: 'drag-over' }>['into'];

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface FoundPlace {
  readonly place: DropPlace;
  /** Where the line goes that shows it. */
  readonly line: Box;
}

const THICKNESS = 4;

/** The line at a side of `box`; `along` is the direction in which its neighbours follow it. */
function lineAt(box: Box, edge: 'before' | 'after', along: 'row' | 'column', rtl: boolean): Box {
  if (along === 'column') {
    const top = edge === 'before' ? box.top : box.top + box.height;
    return { left: box.left, top: top - THICKNESS / 2, width: box.width, height: THICKNESS };
  }
  const left = (edge === 'before') === rtl ? box.left + box.width : box.left;
  return { left: left - THICKNESS / 2, top: box.top, width: THICKNESS, height: box.height };
}

/** How far a point is from a box; nothing within it. */
function distance(box: Box, x: number, y: number): number {
  const across = Math.max(box.left - x, 0, x - box.left - box.width);
  const down = Math.max(box.top - y, 0, y - box.top - box.height);
  return Math.hypot(across, down);
}

function nearest<T extends { readonly box: Box }>(items: readonly T[], x: number, y: number) {
  let best: T | null = null;
  for (const item of items) {
    if (best === null || distance(item.box, x, y) < distance(best.box, x, y)) best = item;
  }
  return best;
}

const seen = ({ box }: { readonly box: Box }): boolean => box.width > 0 || box.height > 0;

export interface Places {
  /** The sections of the page, or the blocks of one, that can be seen, in order. */
  readonly sections: () => readonly { readonly target: PreviewTarget; readonly box: Box }[];
  readonly blocks: (
    section: PreviewTarget,
  ) => readonly { readonly target: PreviewTarget; readonly box: Box }[];
  /** Where a template's sections would be, for one that has none. */
  readonly empty: (template: string) => Box | null;
  readonly rtl: boolean;
}

function sectionPlace(
  { sections, empty, rtl }: Places,
  templates: readonly string[],
  x: number,
  y: number,
): FoundPlace | null {
  const all = sections().filter(seen);
  const near = nearest(
    [
      ...all.filter(({ target }) => templates.includes(target.template)),
      ...templates.flatMap((template) => {
        const box = all.some(({ target }) => target.template === template) ? null : empty(template);
        return box === null ? [] : [{ target: { template, sectionId: null }, box }];
      }),
    ],
    x,
    y,
  );
  if (near === null) return null;
  const { target, box } = near;
  const edge = y < box.top + box.height / 2 ? 'before' : 'after';
  return {
    place: { template: target.template, sectionId: target.sectionId, blockId: null, edge },
    line: lineAt(box, edge, 'column', rtl),
  };
}

function blockPlace(
  { sections, blocks, rtl }: Places,
  into: readonly PreviewTarget[],
  x: number,
  y: number,
): FoundPlace | null {
  const accepts = (target: PreviewTarget) =>
    into.some((it) => it.template === target.template && it.sectionId === target.sectionId);
  const section = nearest(
    sections().filter((item) => seen(item) && accepts(item.target)),
    x,
    y,
  );
  if (section === null) return null;
  const { template, sectionId } = section.target;
  const shown = blocks(section.target).filter(seen);
  const near = nearest(shown, x, y);
  if (near === null) {
    return {
      place: { template, sectionId, blockId: null, edge: 'after' },
      line: lineAt(section.box, 'after', 'column', rtl),
    };
  }
  // Beside one another when a neighbour is not below or above.
  const index = shown.indexOf(near);
  const neighbour = shown[index + 1] ?? shown[index - 1];
  const beside =
    neighbour !== undefined &&
    neighbour.box.top < near.box.top + near.box.height &&
    near.box.top < neighbour.box.top + neighbour.box.height;
  const { box } = near;
  const first = beside ? x < box.left + box.width / 2 !== rtl : y < box.top + box.height / 2;
  const edge = first ? 'before' : 'after';
  return {
    place: { template, sectionId, blockId: near.target.blockId, edge },
    line: lineAt(box, edge, beside ? 'row' : 'column', rtl),
  };
}

/** The place nearest to a point of the screen; `null` when nothing on the page takes it. */
export function findPlace(places: Places, into: DragInto, x: number, y: number): FoundPlace | null {
  return into.kind === 'section'
    ? sectionPlace(places, into.templates, x, y)
    : blockPlace(places, into.sections, x, y);
}
