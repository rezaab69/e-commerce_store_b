// The fields of the style panel (P5-WP11): one for every kind of property an element can have a
// look with (ADR-031). An empty field takes over what applies without it, which it names; what is
// typed is kept once it is valid.
import {
  checkStyleValue,
  parseLength,
  type GradientValue,
  type ShadowValue,
  type StyleContext,
  type StyleProperty,
  themeColor,
  themeColorOf,
} from '@sb/theme-sdk/document';
import {
  Button,
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@sb/ui';
import { RotateCcwIcon } from 'lucide-react';
import { type JSX, type ReactNode, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi } from '../api.ts';
import { useFontOptions } from '../themes/font-options.ts';
import { ImageField } from '../themes/image-field.tsx';
import { optionKey } from './style-changes.ts';

const INHERIT = '__inherit__';

/** A color of the theme, which an element can take instead of one of its own. */
interface ThemeColorOption {
  readonly key: string;
  readonly label: string;
  /** As it is now. */
  readonly color: string;
}

export interface StyleFieldContext {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly canUpload: boolean;
  readonly colors: readonly ThemeColorOption[];
  readonly check: StyleContext;
}

interface FieldProps<T> {
  readonly label: string;
  /** `undefined` when the element says nothing here. */
  readonly value: T | undefined;
  /** What applies without a value here. */
  readonly inherited: T | undefined;
  readonly disabled: boolean;
  /** `undefined` takes the value off. */
  readonly onChange: (value: unknown) => void;
}

/** A label, the way back to nothing of its own, and the control. */
function Row({
  id,
  label,
  set,
  disabled,
  onReset,
  children,
}: {
  readonly id?: string;
  readonly label: string;
  readonly set: boolean;
  readonly disabled: boolean;
  readonly onReset: () => void;
  readonly children: ReactNode;
}): JSX.Element {
  const t = useTranslations('admin.editor.style');
  const Name = id === undefined ? 'span' : Label;
  return (
    <div
      role={id === undefined ? 'group' : undefined}
      aria-label={id === undefined ? label : undefined}
      className="flex flex-col gap-1"
    >
      <div className="flex min-h-7 items-center justify-between gap-2">
        <Name {...(id === undefined ? {} : { htmlFor: id })} className="text-sm font-medium">
          {label}
        </Name>
        {set && !disabled ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 text-fg-muted pointer-coarse:size-11"
            aria-label={t('clearOf', { label })}
            title={t('clear')}
            onClick={onReset}
          >
            <RotateCcwIcon aria-hidden className="size-3.5" />
          </Button>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** Text that is typed until it is something: `parse` gives the value, `null` while it is none. */
function DraftInput({
  id,
  label,
  text,
  placeholder,
  disabled,
  parse,
  onChange,
  className,
  inputMode,
}: {
  readonly id?: string | undefined;
  readonly label?: string | undefined;
  readonly text: string;
  readonly placeholder: string;
  readonly disabled: boolean;
  readonly parse: (text: string) => { readonly value: unknown } | null;
  readonly onChange: (value: unknown) => void;
  readonly className?: string;
  readonly inputMode?: 'decimal' | 'text';
}): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = draft !== null && parse(draft) === null;
  return (
    <Input
      id={id}
      aria-label={label}
      aria-invalid={invalid ? true : undefined}
      dir="ltr"
      autoComplete="off"
      inputMode={inputMode}
      className={className}
      disabled={disabled}
      placeholder={placeholder}
      value={draft ?? text}
      onChange={(event) => {
        const typed = event.target.value;
        setDraft(typed);
        const parsed = parse(typed);
        if (parsed !== null) onChange(parsed.value);
      }}
      onBlur={() => {
        setDraft(null);
      }}
    />
  );
}

function LengthField({
  property,
  label,
  value,
  inherited,
  disabled,
  onChange,
}: FieldProps<unknown> & {
  readonly property: Extract<StyleProperty, { readonly kind: 'length' }>;
}): JSX.Element {
  const t = useTranslations('admin.editor.style');
  const id = useId();
  const own = parseLength(value);
  const without = parseLength(inherited);
  const [chosen, setChosen] = useState<string | null>(null);
  const unit = own?.unit ?? chosen ?? without?.unit ?? property.units[0] ?? 'px';
  const valid = (text: string) =>
    checkStyleValue(property, text, { themeColors: [] }) === null ? { value: text } : null;
  return (
    <Row
      id={id}
      label={label}
      set={value !== undefined}
      disabled={disabled}
      onReset={() => {
        onChange(undefined);
      }}
    >
      <div className="flex gap-1">
        <DraftInput
          id={id}
          inputMode="decimal"
          text={own === null ? '' : String(own.size)}
          placeholder={without?.unit === unit ? String(without.size) : ''}
          disabled={disabled}
          className="min-w-0 flex-1"
          parse={(text) => {
            const typed = text.trim();
            if (typed === '') return { value: undefined };
            // With its unit, or in the one that is chosen.
            return valid(typed) ?? valid(`${typed}${unit}`);
          }}
          onChange={onChange}
        />
        <Select
          value={unit}
          disabled={disabled}
          onValueChange={(next) => {
            setChosen(next);
            const changed = own === null ? null : valid(`${String(own.size)}${next}`);
            if (changed !== null) onChange(changed.value);
          }}
        >
          <SelectTrigger aria-label={t('unitOf', { label })} className="w-18 shrink-0 px-2">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {property.units.map((it) => (
              <SelectItem key={it} value={it}>
                {it}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </Row>
  );
}

/** Where the slider of a property stands while the element says nothing. */
const NEUTRAL: Readonly<Record<string, number>> = {
  opacity: 100,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  scale: 100,
  lineHeight: 1.5,
  columnSpan: 1,
};

function NumberField({
  name,
  property,
  label,
  value,
  inherited,
  disabled,
  onChange,
}: FieldProps<unknown> & {
  readonly name: string;
  readonly property: Extract<StyleProperty, { readonly kind: 'number' }>;
}): JSX.Element {
  const id = useId();
  const own = typeof value === 'number' ? value : null;
  const without = typeof inherited === 'number' ? inherited : null;
  return (
    <Row
      id={id}
      label={label}
      set={value !== undefined}
      disabled={disabled}
      onReset={() => {
        onChange(undefined);
      }}
    >
      <div className="flex items-center gap-2">
        <input
          type="range"
          aria-label={label}
          className="min-w-0 flex-1 accent-accent"
          min={property.min}
          max={property.max}
          step={property.step}
          disabled={disabled}
          value={own ?? without ?? NEUTRAL[name] ?? 0}
          onChange={(event) => {
            onChange(Number(event.target.value));
          }}
        />
        <DraftInput
          id={id}
          inputMode="decimal"
          text={own === null ? '' : String(own)}
          placeholder={String(without ?? NEUTRAL[name] ?? 0)}
          disabled={disabled}
          className="w-18"
          parse={(text) => {
            if (text.trim() === '') return { value: undefined };
            const typed = Number(text);
            return checkStyleValue(property, typed, { themeColors: [] }) === null
              ? { value: typed }
              : null;
          }}
          onChange={onChange}
        />
      </div>
    </Row>
  );
}

function Choice({
  id,
  label,
  value,
  options,
  none,
  disabled,
  onChange,
}: {
  readonly id?: string;
  readonly label?: string;
  readonly value: string | undefined;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly none: string;
  readonly disabled: boolean;
  readonly onChange: (value: string | undefined) => void;
}): JSX.Element {
  return (
    <Select
      value={value ?? INHERIT}
      disabled={disabled}
      onValueChange={(next) => {
        onChange(next === INHERIT ? undefined : next);
      }}
    >
      <SelectTrigger id={id} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={INHERIT}>{none}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const OWN = '__own__';

/** A color of its own or one of the theme's, which follows the theme when that changes. */
function ColorControl({
  id,
  label,
  value,
  inherited,
  disabled,
  context,
  onChange,
}: {
  readonly id?: string;
  readonly label: string;
  readonly value: string | undefined;
  readonly inherited?: string | undefined;
  readonly disabled: boolean;
  readonly context: StyleFieldContext;
  readonly onChange: (value: string | undefined) => void;
}): JSX.Element {
  const t = useTranslations('admin.editor.style');
  const { colors, check } = context;
  const hexOf = (color: string | undefined): string => {
    const setting = color === undefined ? null : themeColorOf(color);
    return (setting === null ? color : colors.find(({ key }) => key === setting)?.color) ?? '';
  };
  const setting = value === undefined ? null : themeColorOf(value);
  const hex = hexOf(value ?? inherited);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={t('pickerOf', { label })}
          className="h-9 w-10 shrink-0 cursor-pointer rounded-md border border-border bg-surface-raised"
          value={/^#[0-9a-f]{6}/i.test(hex) ? hex.slice(0, 7) : '#000000'}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.value + (setting === null ? (value ?? '').slice(7, 9) : ''));
          }}
        />
        <DraftInput
          id={id}
          label={id === undefined ? label : undefined}
          text={setting === null ? (value ?? '') : hex}
          placeholder={hex === '' ? '#rrggbb' : hex}
          disabled={disabled}
          className="min-w-0 flex-1 font-mono"
          parse={(typed) => {
            const text = typed.trim();
            if (text === '') return { value: undefined };
            const color = text.startsWith('#') ? text : `#${text}`;
            return checkStyleValue({ kind: 'color' }, color, check) === null
              ? { value: color }
              : null;
          }}
          onChange={(next) => {
            onChange(next as string | undefined);
          }}
        />
      </div>
      {colors.length === 0 ? null : (
        <Select
          value={setting ?? OWN}
          disabled={disabled}
          onValueChange={(next) => {
            onChange(next === OWN ? hex || undefined : themeColor(next));
          }}
        >
          <SelectTrigger aria-label={t('themeColorOf', { label })}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={OWN}>{t('ownColor')}</SelectItem>
            {colors.map(({ key, label: name, color }) => (
              <SelectItem key={key} value={key}>
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="size-4 rounded-full border border-border"
                    style={{ backgroundColor: color }}
                  />
                  {name}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

function SmallNumber({
  label,
  value,
  min,
  max,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly disabled: boolean;
  readonly onChange: (value: number) => void;
}): JSX.Element {
  const id = useId();
  return (
    <div className="flex flex-col gap-0.5">
      <Label htmlFor={id} className="text-xs font-normal text-fg-muted">
        {label}
      </Label>
      <DraftInput
        id={id}
        inputMode="decimal"
        text={String(value)}
        placeholder=""
        disabled={disabled}
        parse={(text) => {
          const typed = Number(text);
          return text.trim() !== '' && typed >= min && typed <= max ? { value: typed } : null;
        }}
        onChange={(next) => {
          onChange(next as number);
        }}
      />
    </div>
  );
}

/** Shadows to begin with, from a faint one to one that lifts the element off the page. */
const SHADOWS: Readonly<Record<'soft' | 'medium' | 'strong', ShadowValue>> = {
  soft: { x: 0, y: 1, blur: 4, spread: 0, color: '#0000001f' },
  medium: { x: 0, y: 6, blur: 18, spread: -4, color: '#00000033' },
  strong: { x: 0, y: 16, blur: 40, spread: -8, color: '#00000052' },
};

function ShadowControl({
  label,
  value,
  disabled,
  context,
  onChange,
}: {
  readonly label: string;
  readonly value: ShadowValue | undefined;
  readonly disabled: boolean;
  readonly context: StyleFieldContext;
  readonly onChange: (value: unknown) => void;
}): JSX.Element {
  const t = useTranslations('admin.editor.style');
  const insetId = useId();
  const change = (part: Partial<ShadowValue>) => {
    if (value !== undefined) onChange({ ...value, ...part });
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1">
        {(['soft', 'medium', 'strong'] as const).map((name) => (
          <Button
            key={name}
            type="button"
            variant="secondary"
            className="h-8 px-2 text-xs pointer-coarse:h-11"
            disabled={disabled}
            onClick={() => {
              onChange(SHADOWS[name]);
            }}
          >
            {t(`shadows.${name}`)}
          </Button>
        ))}
      </div>
      {value === undefined ? null : (
        <>
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                ['x', -200, 200],
                ['y', -200, 200],
                ['blur', 0, 300],
                ['spread', -100, 100],
              ] as const
            ).map(([key, min, max]) => (
              <SmallNumber
                key={key}
                label={t(`shadow.${key}`)}
                {...{ min, max, disabled }}
                value={value[key]}
                onChange={(next) => {
                  change({ [key]: next });
                }}
              />
            ))}
          </div>
          <ColorControl
            label={t('colorIn', { label })}
            value={value.color}
            disabled={disabled}
            context={context}
            onChange={(color) => {
              if (color !== undefined) change({ color });
            }}
          />
          <div className="flex items-center gap-2">
            <Checkbox
              id={insetId}
              checked={value.inset ?? false}
              disabled={disabled}
              onChange={(event) => {
                change({ inset: event.target.checked });
              }}
            />
            <Label htmlFor={insetId} className="font-normal">
              {t('shadow.inset')}
            </Label>
          </div>
        </>
      )}
    </div>
  );
}

const GRADIENT: GradientValue = { from: '#00000066', to: '#00000000', angle: 180 };

function GradientControl({
  value,
  disabled,
  context,
  onChange,
}: {
  readonly value: GradientValue | undefined;
  readonly disabled: boolean;
  readonly context: StyleFieldContext;
  readonly onChange: (value: unknown) => void;
}): JSX.Element {
  const t = useTranslations('admin.editor.style');
  if (value === undefined) {
    return (
      <Button
        type="button"
        variant="secondary"
        className="w-fit"
        disabled={disabled}
        onClick={() => {
          onChange(GRADIENT);
        }}
      >
        {t('gradient.add')}
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {(['from', 'to'] as const).map((end) => (
        <div key={end} className="flex flex-col gap-0.5">
          <span className="text-xs text-fg-muted">{t(`gradient.${end}`)}</span>
          <ColorControl
            label={t(`gradient.${end}`)}
            value={value[end]}
            disabled={disabled}
            context={context}
            onChange={(color) => {
              if (color !== undefined) onChange({ ...value, [end]: color });
            }}
          />
        </div>
      ))}
      <SmallNumber
        label={t('gradient.angle')}
        value={value.angle}
        min={0}
        max={360}
        disabled={disabled}
        onChange={(angle) => {
          onChange({ ...value, angle });
        }}
      />
    </div>
  );
}

/** Values that are the same in every language. */
const AS_IT_IS = /^\d/;

export function StyleField({
  name,
  property,
  value,
  inherited,
  disabled,
  context,
  onChange,
}: {
  readonly name: string;
  readonly property: StyleProperty;
  readonly value: unknown;
  readonly inherited: unknown;
  readonly disabled: boolean;
  readonly context: StyleFieldContext;
  readonly onChange: (value: unknown) => void;
}): JSX.Element {
  const t = useTranslations('admin.editor.style');
  const id = useId();
  const fonts = useFontOptions();
  const label = t(`properties.${name as 'width'}`);
  const optionLabel = (option: string) =>
    AS_IT_IS.test(option) ? option : t(`options.${optionKey(option) as 'start'}`);
  const without = (named: string | undefined) =>
    named === undefined ? t('notSet') : t('inherits', { value: named });
  const textOf = (it: unknown) => (typeof it === 'string' ? it : undefined);
  const row = (children: ReactNode, labelled = true) => (
    <Row
      {...(labelled ? { id } : {})}
      label={label}
      set={value !== undefined}
      disabled={disabled}
      onReset={() => {
        onChange(undefined);
      }}
    >
      {children}
    </Row>
  );
  switch (property.kind) {
    case 'length':
      return <LengthField {...{ property, label, value, inherited, disabled, onChange }} />;
    case 'number':
      return <NumberField {...{ name, property, label, value, inherited, disabled, onChange }} />;
    case 'choice':
      return row(
        <Choice
          id={id}
          value={textOf(value)}
          options={property.options.map((option) => ({
            value: option,
            label: optionLabel(option),
          }))}
          none={without(typeof inherited === 'string' ? optionLabel(inherited) : undefined)}
          disabled={disabled}
          onChange={onChange}
        />,
      );
    case 'flag':
      return row(
        <Choice
          id={id}
          value={typeof value === 'boolean' ? String(value) : undefined}
          options={['true', 'false'].map((option) => ({
            value: option,
            label: t(`flags.${option as 'true'}`),
          }))}
          none={without(
            typeof inherited === 'boolean' ? t(`flags.${inherited ? 'true' : 'false'}`) : undefined,
          )}
          disabled={disabled}
          onChange={(next) => {
            onChange(next === undefined ? undefined : next === 'true');
          }}
        />,
      );
    case 'color':
      return row(
        <ColorControl
          id={id}
          label={label}
          value={textOf(value)}
          inherited={textOf(inherited)}
          disabled={disabled}
          context={context}
          onChange={onChange}
        />,
      );
    case 'font':
      return row(
        <Choice
          id={id}
          value={textOf(value)}
          options={fonts}
          none={without(fonts.find((font) => font.value === inherited)?.label)}
          disabled={disabled}
          onChange={onChange}
        />,
      );
    case 'image':
      return row(
        <ImageField
          api={context.api}
          storeId={context.storeId}
          canUpload={context.canUpload}
          value={value}
          disabled={disabled}
          id={id}
          label={label}
          withAlt={false}
          onChange={(image) => {
            onChange(image ?? undefined);
          }}
        />,
        false,
      );
    case 'gradient':
      return row(
        <GradientControl
          value={value as GradientValue | undefined}
          {...{ disabled, context, onChange }}
        />,
        false,
      );
    case 'shadow':
      return row(
        <ShadowControl
          label={label}
          value={value as ShadowValue | undefined}
          {...{ disabled, context, onChange }}
        />,
        false,
      );
  }
}
