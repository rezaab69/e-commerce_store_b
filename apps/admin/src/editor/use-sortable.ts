// Dragging in the structure pane (P5.2.1; tech stack §3.4): an item is dropped before or after
// another of the same list, or a block in another section. The pointer's way only: keys and menus
// move items without it.
import {
  draggable,
  dropTargetForElements,
} from '@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter';
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import { type RefObject, useEffect, useEffectEvent, useState } from 'react';

import { dropPosition } from './structure.ts';

/** The list an element is in: a template's sections, or a section's blocks. */
const listOf = ({ template, sectionId, blockId }: PreviewTarget): string =>
  blockId === null ? template : `${template}/${sectionId}`;

export interface SortableOptions {
  /** What is dragged: the row. */
  readonly rowRef: RefObject<HTMLElement | null>;
  /** What others are dropped on: the row with everything under it. */
  readonly itemRef: RefObject<HTMLElement | null>;
  readonly target: PreviewTarget;
  readonly index: number;
  readonly enabled: boolean;
  /** Whether it can be dragged itself; others can be dropped beside one that cannot. */
  readonly movable: boolean;
  /** Whether an element of another list may come here. */
  readonly accepts: (dragged: PreviewTarget) => boolean;
  /** `dragged` was dropped before or after this one. */
  readonly onDrop: (dragged: PreviewTarget, edge: 'before' | 'after') => void;
}

export interface SortableState {
  readonly dragging: boolean;
  /** The side of this item where the dragged one would go. */
  readonly edge: 'before' | 'after' | null;
}

const TARGET = 'sb-structure-target';
const INDEX = 'sb-structure-index';

export function useSortable({
  rowRef,
  itemRef,
  target,
  index,
  enabled,
  movable,
  accepts,
  onDrop,
}: SortableOptions): SortableState {
  const [dragging, setDragging] = useState(false);
  const [edge, setEdge] = useState<SortableState['edge']>(null);
  const dropped = useEffectEvent(onDrop);
  const taken = useEffectEvent(accepts);
  const { template, sectionId, blockId } = target;

  useEffect(() => {
    const row = rowRef.current;
    const item = itemRef.current;
    if (!enabled || row === null || item === null) return;
    const own: PreviewTarget = { template, sectionId, blockId };
    const draggedOf = (data: Readonly<Record<string, unknown>>) =>
      (data[TARGET] ?? null) as PreviewTarget | null;
    const edgeAt = (clientY: number): 'before' | 'after' => {
      const { top, height } = item.getBoundingClientRect();
      return clientY < top + height / 2 ? 'before' : 'after';
    };
    /** Where the dragged item would go; `null` when it would stay where it is. */
    const placeOf = (data: Readonly<Record<string, unknown>>, clientY: number) => {
      const [from, dragged] = [data[INDEX], draggedOf(data)];
      if (typeof from !== 'number' || dragged === null) return null;
      const side = edgeAt(clientY);
      const stays = listOf(dragged) === listOf(own) && dropPosition(from, index, side) === from;
      return stays ? null : { dragged, side };
    };
    const stopDragging = !movable
      ? () => undefined
      : draggable({
          element: row,
          getInitialData: () => ({ [TARGET]: own, [INDEX]: index }),
          onDragStart: () => {
            setDragging(true);
          },
          onDrop: () => {
            setDragging(false);
          },
        });
    const stopTaking = dropTargetForElements({
      element: item,
      canDrop: ({ source }) => {
        const dragged = draggedOf(source.data);
        return dragged !== null && (listOf(dragged) === listOf(own) || taken(dragged));
      },
      onDrag: ({ source, location }) => {
        setEdge(placeOf(source.data, location.current.input.clientY)?.side ?? null);
      },
      onDragLeave: () => {
        setEdge(null);
      },
      onDrop: ({ source, location }) => {
        setEdge(null);
        const place = placeOf(source.data, location.current.input.clientY);
        if (place !== null) dropped(place.dragged, place.side);
      },
    });
    return () => {
      stopDragging();
      stopTaking();
    };
  }, [rowRef, itemRef, template, sectionId, blockId, index, enabled, movable]);

  return { dragging, edge };
}
