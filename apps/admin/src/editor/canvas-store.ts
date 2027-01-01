// What the preview says of the page while it is worked on (P5-WP11): where the selected element is
// and where a drag would go. Apart from the document store, as it changes with every scroll.
import type { DropPlace, Geometry } from '@sb/contracts/editor-bridge';
import { createStore, type StoreApi } from 'zustand/vanilla';

interface CanvasState {
  readonly geometry: Geometry | null;
  readonly dropPlace: DropPlace | null;
}

export type CanvasStore = StoreApi<CanvasState>;

export function createCanvasStore(): CanvasStore {
  return createStore<CanvasState>()(() => ({ geometry: null, dropPlace: null }));
}
