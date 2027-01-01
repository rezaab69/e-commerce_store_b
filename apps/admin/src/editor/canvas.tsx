// The canvas (P5-WP11; storefront §12): the handles the editor draws over the preview, around what
// is selected. The page only tells where the element is and where a drag would go; what the
// handles do is a change of the document like any other, so it is undone, saved and checked the
// same way. Each handle works with the arrow keys as well (NFR-A11Y-02).
import type { EditorMessage, Geometry, PreviewTarget } from '@sb/contracts/editor-bridge';
import { parseLength, sectionAccepts } from '@sb/theme-sdk/document';
import { Button, cn } from '@sb/ui';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  GripVerticalIcon,
  LockIcon,
  LockOpenIcon,
  MoveIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react';
import {
  type JSX,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useRef,
  useState,
} from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import type { ThemeText } from '../themes/theme-text.ts';
import type { Act } from './bulk-panel.tsx';
import type { CanvasStore } from './canvas-store.ts';
import type { EditorStore } from './document-store.ts';
import type { Device, FrameLayout } from './frame-layout.ts';
import { readTemplate, sameTarget, structureOf } from './structure.ts';
import { DEVICE_STATES, inheritedRules, setOf, setStyle, styleOf } from './style-changes.ts';

/** How wide the toolbar is at most, to keep it on the page. */
const TOOLBAR_WIDTH = 330;
const TOOLBAR_HEIGHT = 44;
const LENGTH_MAX = 2_000;
const OFFSET_MAX = 1_000;

export interface CanvasProps {
  readonly editor: EditorStore;
  readonly canvas: CanvasStore;
  readonly text: ThemeText;
  readonly device: Device;
  readonly layout: FrameLayout;
  readonly send: (message: EditorMessage) => void;
  readonly act: Act;
  /** Opens the section library, for a section after this one. */
  readonly onAddAfter: (section: PreviewTarget) => void;
}

interface Drag {
  readonly startX: number;
  readonly startY: number;
  readonly run: string;
}

let drags = 0;

/** Follows the pointer from where it went down until it is let go, wherever it is by then. */
function useDrag({
  onMove,
  onEnd,
}: {
  readonly onMove: (dx: number, dy: number, event: PointerEvent, run: string) => void;
  readonly onEnd?: (dropped: boolean) => void;
}) {
  const [active, setActive] = useState(false);
  const dragRef = useRef<Drag | null>(null);
  const end = (dropped: boolean) => {
    if (dragRef.current === null) return;
    dragRef.current = null;
    setActive(false);
    onEnd?.(dropped);
  };
  return {
    active,
    props: {
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drags += 1;
        // Each drag is one change to undo, however far it goes.
        const run = `drag-${String(drags)}`;
        dragRef.current = { startX: event.clientX, startY: event.clientY, run };
        setActive(true);
      },
      onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
        const drag = dragRef.current;
        if (drag === null) return;
        const { clientX, clientY, nativeEvent } = event;
        onMove(clientX - drag.startX, clientY - drag.startY, nativeEvent, drag.run);
      },
      onPointerUp: () => {
        end(true);
      },
      onPointerCancel: () => {
        end(false);
      },
      onLostPointerCapture: () => {
        end(false);
      },
    },
    cancel: () => {
      end(false);
    },
  };
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Over the frame while something is dragged, so that the page below is not hovered or scrolled. */
function Shield({ cursor }: { readonly cursor: string }): JSX.Element {
  return <div aria-hidden className={cn('pointer-events-auto absolute inset-0', cursor)} />;
}

function Tool({
  label,
  onClick,
  children,
  disabled = false,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
  readonly disabled?: boolean;
}): JSX.Element {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-8 shrink-0 pointer-coarse:size-11"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

export function Canvas(props: CanvasProps): JSX.Element | null {
  const { editor, canvas, text } = props;
  const geometry = useStore(canvas, (state) => state.geometry);
  const selection = useStore(editor, (state) => state.selection);
  const several = useStore(editor, (state) => state.others.length > 0);
  const document = useStore(editor, ({ parts }) =>
    selection === null ? undefined : parts[selection.template]?.document,
  );
  if (geometry === null || selection === null || several) return null;
  // The page has not caught up with the selection yet.
  if (!sameTarget(geometry.target, selection)) return null;
  const sections = structureOf(selection.template, document, text) ?? [];
  const section = sections.find(({ target }) => target.sectionId === selection.sectionId);
  const siblings = selection.blockId === null ? sections : (section?.blocks ?? []);
  const index = siblings.findIndex(({ target }) => sameTarget(target, selection));
  const item = siblings[index];
  if (item === undefined) return null;
  return (
    <Handles
      // Another element's drag is not this one's.
      key={JSON.stringify(selection)}
      {...props}
      document={document}
      geometry={geometry}
      item={item}
      first={index === 0}
      last={index === siblings.length - 1}
    />
  );
}

function Handles({
  editor,
  canvas,
  text,
  device,
  layout,
  send,
  act,
  onAddAfter,
  document,
  geometry,
  item,
  first,
  last,
}: CanvasProps & {
  readonly document: unknown;
  readonly geometry: Geometry;
  readonly item: NonNullable<ReturnType<typeof structureOf>>[number]['blocks'][number];
  readonly first: boolean;
  readonly last: boolean;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const layerRef = useRef<HTMLDivElement>(null);
  const { scale, shown } = layout;
  const { target } = item;
  const isBlock = target.blockId !== null;
  const box = {
    left: geometry.x * scale,
    top: geometry.y * scale,
    width: geometry.width * scale,
    height: geometry.height * scale,
  };
  const state = DEVICE_STATES[device];
  const set = setOf(styleOf(document, target), null);
  const rules = { ...inheritedRules(set, state), ...set[state] };
  /** A length as pixels of the page. */
  const pixels = (value: unknown, around: number): number => {
    const { size, unit } = parseLength(value) ?? { size: 0, unit: 'px' };
    return unit === '%' ? (size / 100) * around : unit === 'rem' ? size * 16 : size;
  };
  const change = (values: Readonly<Record<string, string>>, run: string) => {
    setStyle(
      editor,
      target,
      Object.entries(values).map(([key, value]) => [[state, key], value] as const),
      run,
    );
  };

  // What a drag begins with: the element's own size and place change as it goes on.
  const startRef = useRef({ width: 0, height: 0, x: 0, y: 0 });
  const begin = () => {
    startRef.current = {
      width: geometry.width,
      height: geometry.height,
      x: pixels(rules.offsetX, geometry.width),
      y: pixels(rules.offsetY, geometry.height),
    };
  };
  const setWidth = (width: number, run: string) => {
    if (geometry.around <= 0) return;
    const percent = clamp(Math.round((width / geometry.around) * 100), 5, 100);
    change({ width: `${String(percent)}%` }, run);
  };
  const setHeight = (height: number, run: string) => {
    change({ minHeight: `${String(clamp(Math.round(height), 0, LENGTH_MAX))}px` }, run);
  };
  const setOffset = (x: number, y: number, run: string) => {
    const of = (value: number) => `${String(clamp(Math.round(value), -OFFSET_MAX, OFFSET_MAX))}px`;
    change({ offsetX: of(x), offsetY: of(y) }, run);
  };
  const towardsEnd = geometry.rtl ? -1 : 1;

  const width = useDrag({
    onMove: (dx, _dy, _event, run) => {
      setWidth(startRef.current.width + (dx / scale) * towardsEnd, run);
    },
  });
  const height = useDrag({
    onMove: (_dx, dy, _event, run) => {
      setHeight(startRef.current.height + dy / scale, run);
    },
  });
  const offset = useDrag({
    onMove: (dx, dy, _event, run) => {
      const { x, y } = startRef.current;
      setOffset(x + (dx / scale) * towardsEnd, y + dy / scale, run);
    },
  });
  const grip = useDrag({
    onMove: (_dx, _dy, event) => {
      const layer = layerRef.current?.getBoundingClientRect();
      const template = readTemplate(document);
      if (layer === undefined || template === null) return;
      const { sectionId, blockId, template: key } = target;
      const type = template.sections[sectionId]?.blocks?.[blockId ?? '']?.type ?? '';
      send({
        type: 'drag-over',
        x: (event.clientX - layer.left) / scale,
        y: (event.clientY - layer.top) / scale,
        into:
          blockId === null
            ? { kind: 'section', templates: [key] }
            : {
                kind: 'block',
                sections: template.order
                  .filter(
                    (id) => id === sectionId || sectionAccepts(template, text.manifest, id, type),
                  )
                  .slice(0, 100)
                  .map((id) => ({ template: key, sectionId: id, blockId: null })),
              },
      });
    },
    onEnd: (dropped) => {
      const { dropPlace } = canvas.getState();
      send({ type: 'drag-end' });
      canvas.setState({ dropPlace: null });
      if (dropped && dropPlace !== null) {
        act((actions) => {
          actions.moveTo(target, dropPlace);
        });
      }
    },
  });

  const byKey =
    (move: (x: number, y: number) => void) =>
    (event: KeyboardEvent): void => {
      const step = event.shiftKey ? 10 : 1;
      const [x, y] =
        {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step],
        }[event.key] ?? [];
      if (x === undefined || y === undefined || event.altKey) return;
      event.preventDefault();
      begin();
      move(x, y);
    };
  const keyRun = (handle: string) => `key-${handle}-${JSON.stringify([target, state])}`;
  const withBegin = (drag: ReturnType<typeof useDrag>['props']) => ({
    ...drag,
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      begin();
      drag.onPointerDown(event);
    },
  });

  // Above the element or else below it, so that it covers nothing of it; in it when it fills the
  // preview.
  const above = box.top - TOOLBAR_HEIGHT;
  // Far enough below for the handle on the edge to be a target of its own (WCAG 2.5.8).
  const below = box.top + box.height + 14;
  const beside = above >= 0 ? above : below + TOOLBAR_HEIGHT <= shown.height ? below : box.top + 4;
  const toolbar = {
    top: clamp(beside, 4, Math.max(4, shown.height - TOOLBAR_HEIGHT)),
    left: clamp(box.left, 4, Math.max(4, shown.width - TOOLBAR_WIDTH)),
  };
  const widthNow =
    geometry.around > 0 ? clamp(Math.round((geometry.width / geometry.around) * 100), 0, 100) : 100;
  const endEdge = geometry.rtl ? box.left : box.left + box.width;
  const startEdge = geometry.rtl ? box.left + box.width : box.left;
  const visible = (x: number, y: number) =>
    x >= -12 && y >= -12 && x <= shown.width + 12 && y <= shown.height + 12;
  const middle = clamp(box.top + box.height / 2, box.top, Math.max(box.top, shown.height - 16));
  const handle =
    'pointer-events-auto absolute z-10 -translate-x-1/2 -translate-y-1/2 touch-none rounded-full border-2 border-white bg-accent shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:size-7';
  const locked = item.locked;
  const dragging = grip.active || width.active || height.active || offset.active;
  return (
    <div ref={layerRef} className="pointer-events-none absolute inset-0 overflow-hidden">
      {dragging ? (
        <Shield
          cursor={
            width.active
              ? 'cursor-ew-resize'
              : height.active
                ? 'cursor-ns-resize'
                : 'cursor-grabbing'
          }
        />
      ) : null}
      {box.top > shown.height || box.top + box.height < 0 ? null : (
        <div
          role="toolbar"
          aria-label={t('canvas.toolbar', { name: item.name })}
          // The page has its own direction; the toolbar stands where the element is.
          style={toolbar}
          className="pointer-events-auto absolute flex max-w-[calc(100%-8px)] items-center overflow-x-auto rounded-md border border-border bg-surface-raised text-fg shadow-md"
        >
          {locked ? null : (
            <span
              {...grip.props}
              onKeyDown={(event) => {
                if (event.key === 'Escape') grip.cancel();
              }}
              title={t('canvas.drag')}
              className="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center pointer-coarse:size-11"
            >
              <GripVerticalIcon aria-hidden className="size-4" />
            </span>
          )}
          <span className="max-w-28 truncate px-1 text-xs font-medium">{item.name}</span>
          {locked ? null : (
            <>
              <Tool
                label={t('moveUp')}
                disabled={first}
                onClick={() => {
                  act((actions) => {
                    actions.step(target, -1);
                  });
                }}
              >
                <ArrowUpIcon aria-hidden />
              </Tool>
              <Tool
                label={t('moveDown')}
                disabled={last}
                onClick={() => {
                  act((actions) => {
                    actions.step(target, 1);
                  });
                }}
              >
                <ArrowDownIcon aria-hidden />
              </Tool>
              <Tool
                label={t('duplicate')}
                onClick={() => {
                  act((actions) => {
                    actions.duplicateAll([target]);
                  });
                }}
              >
                <CopyIcon aria-hidden />
              </Tool>
              <Tool
                label={item.hidden ? t('show') : t('hide')}
                onClick={() => {
                  act((actions) => {
                    actions.setHidden(target, !item.hidden);
                  });
                }}
              >
                {item.hidden ? <EyeIcon aria-hidden /> : <EyeOffIcon aria-hidden />}
              </Tool>
            </>
          )}
          {item.locked && !item.ownLock ? null : (
            <Tool
              label={item.ownLock ? t('unlock') : t('lock')}
              onClick={() => {
                act((actions) => {
                  actions.setLocked(target, !item.ownLock);
                });
              }}
            >
              {item.ownLock ? <LockOpenIcon aria-hidden /> : <LockIcon aria-hidden />}
            </Tool>
          )}
          {isBlock ? null : (
            <Tool
              label={t('addBelow')}
              onClick={() => {
                onAddAfter(target);
              }}
            >
              <PlusIcon aria-hidden />
            </Tool>
          )}
          {locked ? null : (
            <Tool
              label={t('remove')}
              onClick={() => {
                act((actions) => {
                  actions.removeAll([target]);
                });
              }}
            >
              <Trash2Icon aria-hidden />
            </Tool>
          )}
        </div>
      )}
      {locked ? null : (
        <>
          {isBlock && visible(endEdge, middle) ? (
            <div
              role="slider"
              tabIndex={0}
              aria-label={t('canvas.width')}
              aria-valuemin={5}
              aria-valuemax={100}
              aria-valuenow={widthNow}
              aria-valuetext={`${String(widthNow)}%`}
              // eslint-disable-next-line no-restricted-syntax -- where it is on the page, in any direction
              style={{ left: endEdge, top: middle }}
              className={cn(handle, 'h-7 w-3 cursor-ew-resize')}
              {...withBegin(width.props)}
              onKeyDown={byKey((x) => {
                if (x === 0) return;
                const by = (x * towardsEnd * geometry.around) / 100;
                setWidth(geometry.width + by, keyRun('width'));
              })}
            />
          ) : null}
          {visible(box.left + box.width / 2, box.top + box.height) ? (
            <div
              role="slider"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label={t('canvas.height')}
              aria-valuemin={0}
              aria-valuemax={LENGTH_MAX}
              aria-valuenow={Math.round(geometry.height)}
              aria-valuetext={`${String(Math.round(geometry.height))}px`}
              // eslint-disable-next-line no-restricted-syntax -- where it is on the page, in any direction
              style={{ left: box.left + box.width / 2, top: box.top + box.height }}
              className={cn(handle, 'h-3 w-7 cursor-ns-resize')}
              {...withBegin(height.props)}
              onKeyDown={byKey((_x, y) => {
                if (y !== 0) setHeight(geometry.height + y, keyRun('height'));
              })}
            />
          ) : null}
          {isBlock && visible(startEdge, middle) ? (
            <button
              type="button"
              aria-label={t('canvas.position')}
              title={t('canvas.position')}
              // eslint-disable-next-line no-restricted-syntax -- where it is on the page, in any direction
              style={{ left: startEdge, top: middle }}
              className={cn(
                handle,
                'flex size-7 cursor-move items-center justify-center text-on-accent opacity-70 hover:opacity-100 focus-visible:opacity-100',
              )}
              {...withBegin(offset.props)}
              onKeyDown={byKey((x, y) => {
                setOffset(
                  startRef.current.x + x * towardsEnd,
                  startRef.current.y + y,
                  keyRun('offset'),
                );
              })}
            >
              <MoveIcon aria-hidden className="size-4" />
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}
