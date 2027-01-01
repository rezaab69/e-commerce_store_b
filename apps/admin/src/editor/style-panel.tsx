// The look of one element (ADR-031; P5-WP11): of the whole of it or a part of it, on the screen
// the preview shows or under the pointer; and, on a panel of their own, how it enters the page,
// how fast it changes and CSS of its own.
import type { EditorMessage, PreviewTarget } from '@sb/contracts/editor-bridge';
import {
  ANIMATION_LIMITS,
  checkElementCss,
  type EntranceAnimation,
  ENTRANCES,
  STYLE_GROUPS,
  STYLE_PARTS,
  type StyleGroup,
} from '@sb/theme-sdk/document';
import {
  Badge,
  Button,
  cn,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@sb/ui';
import { PlayIcon } from 'lucide-react';
import { type JSX, useId, useMemo, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import type { AdminApi } from '../api.ts';
import { useDescribeProblem } from '../themes/describe-problem.ts';
import { effectiveValues, labelOf, type SettingValues } from '../themes/settings-values.ts';
import type { ThemeText } from '../themes/theme-text.ts';
import type { CanvasStore } from './canvas-store.ts';
import { type EditorStore, THEME_SETTINGS } from './document-store.ts';
import type { Device } from './frame-layout.ts';
import { readTemplate, sameTarget } from './structure.ts';
import {
  DEVICE_STATES,
  inheritedRules,
  optionKey,
  setOf,
  setStyle,
  type StoredStyle,
  stylePath,
} from './style-changes.ts';
import { StyleField, type StyleFieldContext } from './style-fields.tsx';

interface PanelProps {
  readonly editor: EditorStore;
  readonly target: PreviewTarget;
  readonly style: StoredStyle | null;
  readonly disabled: boolean;
}

export interface StylePanelProps extends PanelProps {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly canUpload: boolean;
  readonly text: ThemeText;
  readonly canvas: CanvasStore;
  readonly device: Device;
  readonly onDevice: (device: Device) => void;
}

const WHOLE = '__whole__';
const GROUPS = Object.keys(STYLE_GROUPS) as StyleGroup[];
/** What moves nothing under the pointer: an element that grows there would flicker. */
const HOVER_GROUPS: readonly StyleGroup[] = ['typography', 'background', 'border', 'effects'];

function useThemeColors(editor: EditorStore, text: ThemeText): StyleFieldContext['colors'] {
  const stored = useStore(editor, ({ parts }) => parts[THEME_SETTINGS]?.document);
  return useMemo(() => {
    const { settings } = text.theme;
    const values = effectiveValues(settings, (stored ?? {}) as SettingValues);
    return Object.entries(settings).flatMap(([key, { kind, label }]) => {
      const color = values[key];
      return kind === 'color' && typeof color === 'string'
        ? [{ key, color, label: labelOf(text.messages, label) }]
        : [];
    });
  }, [stored, text]);
}

/** What the theme calls a setting it marked in the element. */
function markedLabel(
  editor: EditorStore,
  text: ThemeText,
  target: PreviewTarget,
  setting: string,
): string {
  const document = editor.getState().parts[target.template]?.document;
  const section = readTemplate(document)?.sections[target.sectionId];
  const type = target.blockId === null ? section?.type : section?.blocks?.[target.blockId]?.type;
  const kinds = text.manifest[target.blockId === null ? 'sections' : 'blocks'];
  const label = kinds[type ?? '']?.settings[setting]?.label;
  return label === undefined ? setting : labelOf(text.messages, label);
}

export function StylePanel({
  api,
  storeId,
  canUpload,
  editor,
  text,
  canvas,
  target,
  style,
  device,
  onDevice,
  disabled,
}: StylePanelProps): JSX.Element {
  const t = useTranslations('admin.editor.style');
  const tDevices = useTranslations('admin.editor.devices');
  const partId = useId();
  const [part, setPart] = useState<string | null>(null);
  const [hover, setHover] = useState(false);
  const colors = useThemeColors(editor, text);
  // As text, so that the panel is rendered again only when there are others.
  const marked = useStore(canvas, ({ geometry }) =>
    geometry !== null && sameTarget(geometry.target, target) ? geometry.marked.join(' ') : '',
  );
  const context: StyleFieldContext = {
    ...{ api, storeId, canUpload, colors },
    check: { themeColors: colors.map(({ key }) => key) },
  };
  const state = hover ? 'hover' : DEVICE_STATES[device];
  const set = setOf(style, part);
  const own = set[state] ?? {};
  const inherited = inheritedRules(set, state);
  // Also those with a look that the page does not show now.
  const settings = [
    ...new Set([
      ...marked.split(' ').filter(Boolean),
      ...Object.keys(style?.parts ?? {}).filter((it) => !it.startsWith('@')),
    ]),
  ];
  const styled = new Set(Object.keys(style?.parts ?? {}));
  const partName = (it: string) =>
    it.startsWith('@')
      ? t(`parts.${it.slice(1) as 'headings'}`)
      : markedLabel(editor, text, target, it);
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label={t('state')} className="flex flex-wrap gap-1">
        {(['desktop', 'tablet', 'mobile'] as const).map((it) => (
          <Button
            key={it}
            type="button"
            variant={!hover && it === device ? 'secondary' : 'ghost'}
            aria-pressed={!hover && it === device}
            className="h-8 px-2 text-xs pointer-coarse:h-11"
            onClick={() => {
              setHover(false);
              onDevice(it);
            }}
          >
            {tDevices(it)}
          </Button>
        ))}
        <Button
          type="button"
          variant={hover ? 'secondary' : 'ghost'}
          aria-pressed={hover}
          className="h-8 px-2 text-xs pointer-coarse:h-11"
          onClick={() => {
            setHover(true);
          }}
        >
          {t('hover')}
        </Button>
      </div>
      <p className="text-xs text-fg-muted">{t(`stateHints.${state}`)}</p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={partId}>{t('part')}</Label>
        <Select
          value={part ?? WHOLE}
          onValueChange={(next) => {
            setPart(next === WHOLE ? null : next);
          }}
        >
          <SelectTrigger id={partId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={WHOLE}>{t('whole')}</SelectItem>
            {[...STYLE_PARTS, ...settings].map((it) => (
              <SelectItem key={it} value={it}>
                {styled.has(it) ? t('styledPart', { name: partName(it) }) : partName(it)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {(hover ? HOVER_GROUPS : GROUPS).map((group) => {
        const properties = Object.entries(STYLE_GROUPS[group]);
        const count = properties.filter(([key]) => own[key] !== undefined).length;
        return (
          <details
            key={group}
            open={group === 'layout' || group === 'spacing' || undefined}
            className="rounded-lg border border-border bg-surface-raised shadow-sm"
          >
            <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold">
              {t(`groups.${group}`)}
              {count === 0 ? null : <Badge className="ms-2">{t('changed', { count })}</Badge>}
            </summary>
            <div
              className={cn(
                'gap-3 px-3 pb-3',
                group === 'spacing' ? 'grid grid-cols-2' : 'flex flex-col',
              )}
            >
              {properties.map(([key, property]) => (
                <StyleField
                  key={`${JSON.stringify([part, state])}${key}`}
                  name={key}
                  property={property}
                  value={own[key]}
                  inherited={inherited[key]}
                  disabled={disabled}
                  context={context}
                  onChange={(value) => {
                    const path = stylePath(part, state, key);
                    setStyle(editor, target, [[path, value]], JSON.stringify([target, path]));
                  }}
                />
              ))}
            </div>
          </details>
        );
      })}
    </div>
  );
}

function Milliseconds({
  label,
  value,
  limits,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly value: number | undefined;
  readonly limits: { readonly min: number; readonly max: number; readonly default: number };
  readonly disabled: boolean;
  readonly onChange: (value: number | undefined) => void;
}): JSX.Element {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const valid = (text: string) =>
    text.trim() === '' || (Number(text) >= limits.min && Number(text) <= limits.max);
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        dir="ltr"
        inputMode="numeric"
        disabled={disabled}
        aria-invalid={draft !== null && !valid(draft) ? true : undefined}
        placeholder={String(limits.default)}
        value={draft ?? (value === undefined ? '' : String(value))}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          if (valid(text)) onChange(text.trim() === '' ? undefined : Number(text));
        }}
        onBlur={() => {
          setDraft(null);
        }}
      />
    </div>
  );
}

const NO_ENTRANCE = '__none__';

export function AdvancedPanel({
  editor,
  target,
  style,
  disabled,
  send,
}: PanelProps & { readonly send: (message: EditorMessage) => void }): JSX.Element {
  const t = useTranslations('admin.editor.style.advanced');
  const describe = useDescribeProblem();
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const animation = style?.animation as EntranceAnimation | undefined;
  const css = typeof style?.css === 'string' ? style.css : '';
  const set = (key: string, value: unknown) => {
    setStyle(editor, target, [[[key], value]], JSON.stringify([target, key]));
  };
  const animate = (next: EntranceAnimation | undefined) => {
    set('animation', next);
    if (next !== undefined) send({ type: 'replay', target });
  };
  const withMember = (key: 'duration' | 'delay', value: number | undefined) => {
    if (animation === undefined) return;
    const rest = Object.fromEntries(
      Object.entries(animation).filter(([it]) => it !== key),
    ) as unknown as EntranceAnimation;
    animate(value === undefined ? rest : { ...rest, [key]: value });
  };
  const cssProblem = draft === null ? null : checkElementCss(draft);
  const problemText = () => {
    if (cssProblem === null) return null;
    const { code, params } = cssProblem;
    if (code === 'css_not_allowed') {
      return describe({ code, construct: params?.construct as 'url()' });
    }
    return code === 'too_long'
      ? describe({ code, maximum: Number(params?.maximum) })
      : t('cssUnbalanced');
  };
  const problem = problemText();
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby={`${id}-entrance`} className="flex flex-col gap-3">
        <h3 id={`${id}-entrance`} className="text-sm font-semibold">
          {t('entrance')}
        </h3>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-name`}>{t('animation')}</Label>
          <Select
            value={animation?.name ?? NO_ENTRANCE}
            disabled={disabled}
            onValueChange={(next) => {
              const name = ENTRANCES.find((it) => it === next);
              animate(name === undefined ? undefined : { ...animation, name });
            }}
          >
            <SelectTrigger id={`${id}-name`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_ENTRANCE}>{t('none')}</SelectItem>
              {ENTRANCES.map((name) => (
                <SelectItem key={name} value={name}>
                  {t(`entrances.${optionKey(name) as 'fade'}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {animation === undefined ? null : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Milliseconds
                label={t('duration')}
                value={animation.duration}
                limits={ANIMATION_LIMITS.duration}
                disabled={disabled}
                onChange={(value) => {
                  withMember('duration', value);
                }}
              />
              <Milliseconds
                label={t('delay')}
                value={animation.delay}
                limits={ANIMATION_LIMITS.delay}
                disabled={disabled}
                onChange={(value) => {
                  withMember('delay', value);
                }}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              className="w-fit"
              onClick={() => {
                send({ type: 'replay', target });
              }}
            >
              <PlayIcon aria-hidden />
              {t('replay')}
            </Button>
          </>
        )}
        <p className="text-xs text-fg-muted">{t('entranceHint')}</p>
      </section>
      <section aria-labelledby={`${id}-hover`} className="flex flex-col gap-3">
        <h3 id={`${id}-hover`} className="text-sm font-semibold">
          {t('hover')}
        </h3>
        <Milliseconds
          label={t('transition')}
          value={typeof style?.transition === 'number' ? style.transition : undefined}
          limits={ANIMATION_LIMITS.transition}
          disabled={disabled}
          onChange={(value) => {
            set('transition', value);
          }}
        />
        <p className="text-xs text-fg-muted">{t('hoverHint')}</p>
      </section>
      <section aria-labelledby={`${id}-css`} className="flex flex-col gap-2">
        <h3 id={`${id}-css`} className="text-sm font-semibold">
          {t('css')}
        </h3>
        <Textarea
          aria-labelledby={`${id}-css`}
          aria-describedby={problem === null ? `${id}-hint` : `${id}-hint ${id}-problem`}
          aria-invalid={problem === null ? undefined : true}
          dir="ltr"
          rows={8}
          spellCheck={false}
          className="font-mono text-xs"
          placeholder={'& {\n  letter-spacing: 0.02em;\n}'}
          disabled={disabled}
          value={draft ?? css}
          onChange={(event) => {
            const typed = event.target.value;
            setDraft(typed);
            if (checkElementCss(typed) === null) {
              set('css', typed.trim() === '' ? undefined : typed);
            }
          }}
        />
        {problem === null ? null : (
          <p id={`${id}-problem`} role="alert" className="text-sm text-danger">
            {problem}
          </p>
        )}
        <p id={`${id}-hint`} className="text-xs text-fg-muted">
          {t('cssHint')}
        </p>
      </section>
    </div>
  );
}
