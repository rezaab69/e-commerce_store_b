// Dragging in the structure pane (P5.2.1; tech stack §3.4): an item is dropped before or after
// another of the same list. The pointer's way only: keys and menus move items without it.
import {
  draggable,
  dropTargetForElements,
} from '@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter';
import { type RefObject, useEffect, useEffectEvent, useState } from 'react';

import { dropPosition } from './structure.ts';

export interface SortableOptions {
  /** What is dragged: the row. */
  readonly rowRef: RefObject<HTMLElement | null>;
  /** What others are dropped on: the row with everything under it. */
  readonly itemRef: RefObject<HTMLElement | null>;
  /** The list the item is in; items of another list are not taken. */
  readonly list: string;
  readonly index: number;
  readonly enabled: boolean;
  /** The item at `from` was dropped here, to be at `to`. */
  readonly onDrop: (from: number, to: number) => void;
}

export interface SortableState {
  readonly dragging: boolean;
  /** The side of this item where the dragged one would go. */
  readonly edge: 'before' | 'after' | null;
}

const LIST = 'sb-structure-list';
const INDEX = 'sb-structure-index';

export function useSortable({
  rowRef,
  itemRef,
  list,
  index,
  enabled,
  onDrop,
}: SortableOptions): SortableState {
  const [dragging, setDragging] = useState(false);
  const [edge, setEdge] = useState<SortableState['edge']>(null);
  const dropped = useEffectEvent(onDrop);

  useEffect(() => {
    const row = rowRef.current;
    const item = itemRef.current;
    if (!enabled || row === null || item === null) return;
    const edgeAt = (clientY: number): 'before' | 'after' => {
      const { top, height } = item.getBoundingClientRect();
      return clientY < top + height / 2 ? 'before' : 'after';
    };
    /** Where the dragged item would go; `null` when it would stay where it is. */
    const placeOf = (data: Readonly<Record<string, unknown>>, clientY: number) => {
      const from = data[INDEX];
      if (typeof from !== 'number') return null;
      const side = edgeAt(clientY);
      const to = dropPosition(from, index, side);
      return to === from ? null : { from, to, side };
    };
    const stopDragging = draggable({
      element: row,
      getInitialData: () => ({ [LIST]: list, [INDEX]: index }),
      onDragStart: () => {
        setDragging(true);
      },
      onDrop: () => {
        setDragging(false);
      },
    });
    const stopTaking = dropTargetForElements({
      element: item,
      canDrop: ({ source }) => source.data[LIST] === list,
      onDrag: ({ source, location }) => {
        setEdge(placeOf(source.data, location.current.input.clientY)?.side ?? null);
      },
      onDragLeave: () => {
        setEdge(null);
      },
      onDrop: ({ source, location }) => {
        setEdge(null);
        const place = placeOf(source.data, location.current.input.clientY);
        if (place !== null) dropped(place.from, place.to);
      },
    });
    return () => {
      stopDragging();
      stopTaking();
    };
  }, [rowRef, itemRef, list, index, enabled]);

  return { dragging, edge };
}
