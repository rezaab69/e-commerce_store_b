// A form for any settings schema of a theme's manifest (P3.6.3): one field for every kind of
// setting, grouped as the theme groups them, labelled in the theme's text, and shown while their
// `visibleIf` holds. A setting that differs from its default can be reset to it, and a color warns
// when text would be hard to read (P5.3.1, P5.3.2). Controlled: it shows `values` and reports each
// change, so that the theme settings page (P3.6.4) and the theme editor's inspector share it.
import {
  FONT_CATALOG,
  type MenuLink,
  SETTING_ALIGNMENTS,
  SETTING_SPACINGS,
  type SettingDescriptor,
  type SettingsSchemaOf,
  settingGroups,
} from '@sb/contracts';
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
  Textarea,
} from '@sb/ui';
import { dateTimeInputOf, parseDateTimeInput } from '@sb/i18n';
import { sourceKeyOf } from '@sb/theme-sdk/document';
import { RichTextEditor } from '@sb/ui/rich-text';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownIcon, ArrowUpIcon, RotateCcwIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import { type JSX, type ReactNode, useId, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';

import {
  type AdminApi,
  appInstallationsQuery,
  type Media,
  menusQuery,
  type MetafieldDefinition,
} from '../api.ts';
import { CollectionPicker } from '../catalog/collection-picker.tsx';
import { ProductPicker } from '../catalog/product-picker.tsx';
import { useRichTextLabels } from '../catalog/rich-text-labels.ts';
import { ContentPicker } from '../content/content-picker.tsx';
import { LinkDialog, linkKey, useDescribeLink, useLinkTitles } from '../content/links.tsx';
import { MediaPicker } from '../media/media-picker.tsx';
import { useFormattersOf } from '../stores/use-store-formatters.ts';
import { ConnectedSource, SourceMenu, sourcesFor } from './custom-data-source.tsx';
import {
  baselineOf,
  contrastProblems,
  isChanged,
  labelOf,
  type SettingValues,
  visibleSettings,
} from './settings-values.ts';

const NONE = '__none__';

interface SettingsFormContext {
  readonly api: AdminApi;
  readonly storeId: string;
  /** The theme's text in the admin's language (`getThemeManifest`). */
  readonly messages: SettingValues;
  /** The theme's color schemes, or `null` when it has none. */
  readonly colorSchemes: readonly string[] | null;
  readonly canUpload: boolean;
  /** The store's fields of what the page shows, which settings can show (CAT-010). */
  readonly sources?: readonly MetafieldDefinition[];
}

export interface SettingsFormProps {
  readonly schema: SettingsSchemaOf;
  readonly values: SettingValues;
  readonly onChange: (key: string, value: unknown) => void;
  /** A message for each setting with a problem, by key. */
  readonly errors: Readonly<Record<string, string>>;
  readonly disabled: boolean;
  readonly context: SettingsFormContext;
  /** The level of the groups' headings: 2 unless the form is under one of that level. */
  readonly headingLevel?: 2 | 3;
}

export function SettingsForm({
  schema,
  values,
  onChange,
  errors,
  disabled,
  context,
  headingLevel = 2,
}: SettingsFormProps): JSX.Element {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const t = useTranslations('admin.themes.settingsForm');
  const links = Object.entries(schema).flatMap(([key, descriptor]) =>
    descriptor.kind === 'link' && isLink(values[key]) ? [values[key]] : [],
  );
  const resources = Object.entries(schema).flatMap(([key, descriptor]): MenuLink[] => {
    const value = values[key];
    switch (descriptor.kind) {
      case 'product':
      case 'collection':
      case 'page':
      case 'blog':
        return typeof value === 'string' && value !== ''
          ? [{ type: descriptor.kind, id: value }]
          : [];
      case 'product_list':
      case 'collection_list': {
        const type = descriptor.kind === 'product_list' ? 'product' : 'collection';
        return Array.isArray(value)
          ? value.flatMap((id) => (typeof id === 'string' ? [{ type, id }] : []))
          : [];
      }
      case 'text':
      case 'textarea':
      case 'richtext':
      case 'html':
      case 'css':
      case 'number':
      case 'range':
      case 'checkbox':
      case 'select':
      case 'segmented':
      case 'color':
      case 'color_scheme':
      case 'font':
      case 'alignment':
      case 'spacing':
      case 'image':
      case 'video_url':
      case 'link':
      case 'date_time':
      case 'menu':
      case 'app_block':
        return [];
    }
  });
  const titles = useLinkTitles(context.api, context.storeId, [...links, ...resources]);
  return (
    <div className="flex flex-col gap-6">
      {settingGroups(schema).map(({ group, keys }) => {
        const shown = visibleSettings(schema, keys, values);
        if (shown.length === 0) return null;
        const fields = shown.map((key) => {
          const descriptor = schema[key];
          return descriptor === undefined ? null : (
            <SettingField
              key={key}
              name={key}
              descriptor={descriptor}
              value={values[key]}
              onChange={(value) => {
                onChange(key, value);
              }}
              error={errors[key]}
              disabled={disabled}
              context={context}
              titles={titles}
              warnings={contrastProblems(schema, values, key).map(({ partner, ratio }) =>
                t('lowContrast', {
                  other: labelOf(context.messages, schema[partner]?.label ?? partner),
                  // Rounded down: 4.49 is not 4.5.
                  ratio: Math.floor(ratio * 10) / 10,
                }),
              )}
            />
          );
        });
        return group === null ? (
          <div key="" className="flex flex-col gap-4">
            {fields}
          </div>
        ) : (
          <section
            key={group}
            aria-label={labelOf(context.messages, `groups.${group}`)}
            className="flex flex-col gap-4 rounded-lg border border-border bg-surface-raised p-4"
          >
            <Heading className="text-base font-semibold">
              {labelOf(context.messages, `groups.${group}`) === `groups.${group}`
                ? group
                : labelOf(context.messages, `groups.${group}`)}
            </Heading>
            {fields}
          </section>
        );
      })}
      {Object.keys(schema).length === 0 ? (
        <p className="text-sm text-fg-muted">{t('noSettings')}</p>
      ) : null}
    </div>
  );
}

function isLink(value: unknown): value is MenuLink {
  return typeof value === 'object' && value !== null && 'type' in value;
}

function isImage(value: unknown): value is { readonly mediaId: string; readonly alt?: string } {
  return typeof value === 'object' && value !== null && 'mediaId' in value;
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

interface Aria {
  readonly id: string;
  readonly 'aria-describedby': string | undefined;
  readonly 'aria-invalid': true | undefined;
  readonly disabled: boolean;
}

interface FieldProps {
  readonly name: string;
  readonly descriptor: SettingDescriptor;
  readonly value: unknown;
  readonly onChange: (value: unknown) => void;
  readonly error: string | undefined;
  readonly disabled: boolean;
  readonly context: SettingsFormContext;
  readonly titles: ReadonlyMap<string, string>;
  /** What to know about the value, which may be kept all the same. */
  readonly warnings: readonly string[];
}

/** What is under a control: the theme's help text, warnings and the problem. */
interface NotesProps {
  readonly id: string;
  readonly info: string | null;
  readonly warnings: readonly string[];
  readonly error: string | undefined;
}

function Notes({ id, info, warnings, error }: NotesProps): JSX.Element {
  return (
    <>
      {info === null ? null : (
        <p id={`${id}-info`} className="text-sm text-fg-muted">
          {info}
        </p>
      )}
      {warnings.length === 0 ? null : (
        <ul id={`${id}-warnings`} className="flex flex-col gap-1 text-sm">
          {warnings.map((warning) => (
            <li key={warning} className="flex gap-1.5">
              <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
              {warning}
            </li>
          ))}
        </ul>
      )}
      {error === undefined ? null : (
        <p id={`${id}-error`} className="text-sm text-danger">
          {error}
        </p>
      )}
    </>
  );
}

/** A label, the control and the notes on it, wired for assistive technology. */
function Field({
  id,
  label,
  children,
  as = 'label',
  ...notes
}: NotesProps & {
  readonly label: string;
  readonly children: ReactNode;
  /** `legend` for a group of controls, which a fieldset names. */
  readonly as?: 'label' | 'legend';
}): JSX.Element {
  const body = (
    <>
      {children}
      <Notes id={id} {...notes} />
    </>
  );
  return as === 'legend' ? (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      {body}
    </fieldset>
  ) : (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {body}
    </div>
  );
}

function describedBy({ id, info, warnings, error }: NotesProps): string | undefined {
  const ids = [
    info === null ? null : `${id}-info`,
    warnings.length === 0 ? null : `${id}-warnings`,
    error === undefined ? null : `${id}-error`,
  ];
  const joined = ids.filter((part) => part !== null).join(' ');
  return joined === '' ? undefined : joined;
}

/** A setting's control, and the way back to its default once it differs from it. */
function SettingField(props: FieldProps): JSX.Element {
  const { descriptor, value, onChange, disabled, context } = props;
  const t = useTranslations('admin.themes.settingsForm');
  const fieldRef = useRef<HTMLDivElement>(null);
  const label = labelOf(context.messages, descriptor.label);
  const fields = sourcesFor(descriptor, context.sources ?? []);
  const source = sourceKeyOf(value);
  /** The control is another one now: focus stays with its setting. */
  const focusSoon = () => {
    setTimeout(() => {
      fieldRef.current?.querySelector<HTMLElement>('input, textarea, button')?.focus();
    });
  };
  if (source !== null) {
    return (
      <div ref={fieldRef}>
        <ConnectedSource
          label={label}
          fieldKey={source}
          fields={fields}
          error={props.error}
          disabled={disabled}
          onDisconnect={() => {
            onChange(baselineOf(descriptor));
            focusSoon();
          }}
        />
      </div>
    );
  }
  return (
    <div ref={fieldRef} className="flex flex-col gap-1">
      <SettingControl {...props} />
      {disabled ? null : (
        <SourceMenu
          label={label}
          fields={fields}
          onChoose={(key) => {
            onChange({ metafield: key });
            focusSoon();
          }}
        />
      )}
      {!disabled && isChanged(descriptor, value) ? (
        <Button
          type="button"
          variant="ghost"
          aria-label={t('resetOf', { label })}
          className="h-7 w-fit gap-1.5 px-1.5 text-xs font-normal text-fg-muted pointer-coarse:h-11"
          onClick={() => {
            onChange(baselineOf(descriptor));
            // The button goes: focus stays with its setting.
            fieldRef.current
              ?.querySelector<HTMLElement>(
                '[contenteditable="true"], input:checked, input:not([type="radio"]), textarea, button',
              )
              ?.focus();
          }}
        >
          <RotateCcwIcon aria-hidden className="size-3.5" />
          {t('reset')}
        </Button>
      ) : null}
    </div>
  );
}

function SettingControl(props: FieldProps): JSX.Element {
  const { descriptor, value, onChange, error, disabled, context, warnings } = props;
  const t = useTranslations('admin.themes.settingsForm');
  const richTextLabels = useRichTextLabels();
  const id = `setting-${props.name}-${useId()}`;
  const label = labelOf(context.messages, descriptor.label);
  const info = descriptor.info === undefined ? null : labelOf(context.messages, descriptor.info);
  const notes = { id, info, warnings, error };
  const aria: Aria = {
    id,
    'aria-describedby': describedBy(notes),
    'aria-invalid': error === undefined ? undefined : true,
    disabled,
  };
  const text = typeof value === 'string' ? value : '';
  const field = (children: ReactNode, as?: 'legend') => (
    <Field {...notes} label={label} {...(as ? { as } : {})}>
      {children}
    </Field>
  );

  switch (descriptor.kind) {
    case 'text':
      return field(
        <Input
          {...aria}
          value={text}
          maxLength={descriptor.maxLength}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />,
      );
    case 'textarea':
    case 'html':
    case 'css': {
      const code = descriptor.kind !== 'textarea';
      return field(
        <Textarea
          {...aria}
          value={text}
          rows={code ? 8 : 4}
          maxLength={descriptor.maxLength}
          {...(code
            ? { dir: 'ltr', className: 'font-mono text-sm', spellCheck: false, wrap: 'off' }
            : {})}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />,
      );
    }
    case 'richtext':
      return (
        <div className="flex flex-col gap-1.5">
          <RichTextEditor
            id={id}
            value={text}
            onChange={onChange}
            label={label}
            labels={richTextLabels}
            disabled={disabled}
            invalid={error !== undefined}
            {...(aria['aria-describedby'] === undefined
              ? {}
              : { describedBy: aria['aria-describedby'] })}
          />
          <Notes {...notes} />
        </div>
      );
    case 'number':
      return field(
        <Input
          {...aria}
          type="number"
          inputMode="decimal"
          className="max-w-40"
          value={typeof value === 'number' ? String(value) : ''}
          {...(descriptor.min === undefined ? {} : { min: descriptor.min })}
          {...(descriptor.max === undefined ? {} : { max: descriptor.max })}
          {...(descriptor.step === undefined ? {} : { step: descriptor.step })}
          onChange={(event) => {
            onChange(event.target.value === '' ? null : event.target.valueAsNumber);
          }}
        />,
      );
    case 'range': {
      const current = typeof value === 'number' ? value : descriptor.default;
      return field(
        <div className="flex items-center gap-3">
          <input
            {...aria}
            type="range"
            className="w-full max-w-sm accent-accent"
            min={descriptor.min}
            max={descriptor.max}
            step={descriptor.step}
            value={current}
            aria-valuetext={t('rangeValue', { value: current, unit: descriptor.unit ?? '' })}
            onChange={(event) => {
              onChange(event.target.valueAsNumber);
            }}
          />
          <output htmlFor={id} className="min-w-16 text-sm tabular-nums">
            {t('rangeValue', { value: current, unit: descriptor.unit ?? '' })}
          </output>
        </div>,
      );
    }
    case 'checkbox':
      return (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium">
            <Checkbox
              {...aria}
              checked={value === true}
              onChange={(event) => {
                onChange(event.target.checked);
              }}
            />
            {label}
          </label>
          <Notes {...notes} />
        </div>
      );
    case 'select':
      return field(
        <ChoiceSelect
          {...aria}
          value={text}
          options={descriptor.options.map((option) => ({
            value: option.value,
            label: labelOf(context.messages, option.label),
          }))}
          onChange={onChange}
        />,
      );
    case 'segmented':
    case 'alignment':
    case 'spacing': {
      const options =
        descriptor.kind === 'segmented'
          ? descriptor.options.map((option) => ({
              value: option.value,
              label: labelOf(context.messages, option.label),
            }))
          : descriptor.kind === 'alignment'
            ? SETTING_ALIGNMENTS.map((option) => ({
                value: option,
                label: t(`alignment.${option}`),
              }))
            : SETTING_SPACINGS.map((option) => ({
                value: option,
                // Message keys are camelCase: `2xl` is `xxl`.
                label: t(`spacing.${option === '2xl' ? 'xxl' : option}`),
              }));
      return field(
        <Segmented
          name={id}
          value={text}
          options={options}
          disabled={disabled}
          describedBy={describedBy(notes)}
          onChange={onChange}
        />,
        'legend',
      );
    }
    case 'color':
      return field(
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label={t('colorPicker', { label })}
            className="h-9 w-12 cursor-pointer rounded-md border border-border bg-surface-raised"
            value={/^#[0-9a-f]{6}/i.test(text) ? text.slice(0, 7) : '#000000'}
            disabled={disabled}
            onChange={(event) => {
              // Keeps the alpha of an `#rrggbbaa` color.
              onChange(event.target.value + text.slice(7, 9));
            }}
          />
          <Input
            {...aria}
            dir="ltr"
            className="max-w-36 font-mono"
            value={text}
            placeholder={t('colorPlaceholder')}
            maxLength={9}
            onChange={(event) => {
              onChange(event.target.value.trim());
            }}
          />
        </div>,
      );
    case 'color_scheme':
      return field(
        context.colorSchemes === null ? (
          <Input
            {...aria}
            dir="ltr"
            value={text}
            onChange={(event) => {
              onChange(event.target.value);
            }}
          />
        ) : (
          <ChoiceSelect
            {...aria}
            value={text}
            options={context.colorSchemes.map((scheme) => ({
              value: scheme,
              label: labelOf(context.messages, `colorSchemes.${scheme}`).replace(
                `colorSchemes.${scheme}`,
                scheme,
              ),
            }))}
            onChange={onChange}
          />
        ),
      );
    case 'font':
      // The curated catalog (P3.8.5): a family's own name, the system stacks' in words.
      return field(
        <ChoiceSelect
          {...aria}
          value={text}
          options={FONT_CATALOG.map((font) => ({
            value: font.id,
            label:
              font.id === 'system-sans'
                ? t('systemSans')
                : font.id === 'system-serif'
                  ? t('systemSerif')
                  : font.name,
          }))}
          onChange={onChange}
        />,
      );
    case 'video_url':
      return field(
        <Input
          {...aria}
          dir="ltr"
          type="url"
          inputMode="url"
          placeholder={t('videoPlaceholder')}
          value={text}
          onChange={(event) => {
            onChange(event.target.value.trim());
          }}
        />,
      );
    case 'image':
      return field(<ImageSetting {...props} id={id} label={label} />, 'legend');
    case 'link':
      return field(<LinkSetting {...props} label={label} />, 'legend');
    case 'product':
    case 'collection':
    case 'page':
    case 'blog':
      return field(<ResourceSetting {...props} kind={descriptor.kind} label={label} />, 'legend');
    case 'product_list':
    case 'collection_list':
      return field(
        <ResourceListSetting
          {...props}
          kind={descriptor.kind === 'product_list' ? 'product' : 'collection'}
          max={descriptor.max}
          label={label}
        />,
        'legend',
      );
    case 'menu':
      return field(<MenuSetting {...props} aria={aria} />);
    case 'app_block':
      return field(<AppBlockSetting {...props} aria={aria} />);
    case 'date_time':
      return field(<DateTimeSetting {...props} aria={aria} />);
  }
}

function ChoiceSelect({
  id,
  value,
  options,
  onChange,
  disabled,
  'aria-describedby': describedByIds,
  'aria-invalid': invalid,
  allowNone,
  noneLabel,
}: {
  readonly id: string;
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly onChange: (value: unknown) => void;
  readonly disabled: boolean;
  readonly 'aria-describedby': string | undefined;
  readonly 'aria-invalid': true | undefined;
  readonly allowNone?: boolean;
  readonly noneLabel?: string;
}): JSX.Element {
  return (
    <Select
      value={value === '' && allowNone === true ? NONE : value}
      disabled={disabled}
      onValueChange={(next) => {
        onChange(next === NONE ? null : next);
      }}
    >
      <SelectTrigger
        id={id}
        className="max-w-sm"
        aria-describedby={describedByIds}
        aria-invalid={invalid}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {allowNone === true ? <SelectItem value={NONE}>{noneLabel}</SelectItem> : null}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Segmented({
  name,
  value,
  options,
  disabled,
  describedBy: describedByIds,
  onChange,
}: {
  readonly name: string;
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly disabled: boolean;
  readonly describedBy: string | undefined;
  readonly onChange: (value: unknown) => void;
}): JSX.Element {
  return (
    <div
      className="inline-flex w-fit flex-wrap rounded-md border border-border-strong p-0.5"
      aria-describedby={describedByIds}
    >
      {options.map((option) => (
        <label
          key={option.value}
          className="relative cursor-pointer rounded px-3 py-1.5 text-sm has-checked:bg-accent has-checked:text-on-accent has-focus-visible:outline-2 has-focus-visible:outline-focus"
        >
          <input
            type="radio"
            className="sr-only"
            name={name}
            value={option.value}
            checked={value === option.value}
            disabled={disabled}
            onChange={() => {
              onChange(option.value);
            }}
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}

function ImageSetting({
  value,
  onChange,
  disabled,
  context,
  id,
  label,
}: FieldProps & { readonly id: string; readonly label: string }): JSX.Element {
  const t = useTranslations('admin.themes.settingsForm');
  const [picking, setPicking] = useState(false);
  const [known, setKnown] = useState<Media | null>(null);
  const image = isImage(value) ? value : null;
  const media = useQuery({
    queryKey: ['stores', context.storeId, 'media', image?.mediaId ?? ''] as const,
    queryFn: ({ signal }) =>
      context.api.getMedia(
        { params: { storeId: context.storeId, mediaId: image?.mediaId ?? '' } },
        { signal },
      ),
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
              variant="ghost"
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
      {image === null ? null : (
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
              const rest = Object.fromEntries(
                Object.entries(image).filter(([field]) => field !== 'alt'),
              );
              onChange(alt === '' ? rest : { ...rest, alt });
            }}
          />
        </div>
      )}
      <MediaPicker
        api={context.api}
        storeId={context.storeId}
        open={picking}
        onOpenChange={setPicking}
        multiple={false}
        title={t('chooseImage')}
        confirmLabel={() => t('useImage')}
        initialSelected={image === null ? [] : [image.mediaId]}
        canUpload={context.canUpload}
        onConfirm={([mediaId], media) => {
          setPicking(false);
          if (mediaId === undefined) return;
          setKnown(media.get(mediaId) ?? null);
          onChange({ mediaId });
        }}
      />
    </div>
  );
}

function LinkSetting({
  value,
  onChange,
  disabled,
  context,
  titles,
  label,
}: FieldProps & { readonly label: string }): JSX.Element {
  const t = useTranslations('admin.themes.settingsForm');
  const describeLink = useDescribeLink();
  const [editing, setEditing] = useState(false);
  const link = isLink(value) ? value : null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm" dir="auto">
        {link === null ? t('noLink') : describeLink(link, titles)}
      </p>
      <Button
        type="button"
        variant="secondary"
        disabled={disabled}
        onClick={() => {
          setEditing(true);
        }}
      >
        {link === null ? t('chooseLink') : t('changeLink')}
      </Button>
      {link === null ? null : (
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          aria-label={t('removeOf', { label })}
          onClick={() => {
            onChange(null);
          }}
        >
          {t('remove')}
        </Button>
      )}
      <LinkDialog
        api={context.api}
        storeId={context.storeId}
        open={editing}
        onOpenChange={setEditing}
        heading={label}
        initial={{ title: null, link }}
        titles={titles}
        onConfirm={(choice) => {
          onChange(choice.link);
        }}
      />
    </div>
  );
}

/** An instant, written in the store's time zone (NFR-I18N-03) and stored in UTC. */
function DateTimeSetting({
  value,
  onChange,
  context,
  aria,
}: FieldProps & { readonly aria: Aria }): JSX.Element {
  const t = useTranslations('admin.themes.settingsForm');
  const { timeZone } = useFormattersOf(context.api, context.storeId);
  return (
    <div className="flex flex-col gap-1.5">
      <Input
        {...aria}
        type="datetime-local"
        className="max-w-64"
        value={typeof value === 'string' ? dateTimeInputOf(new Date(value), timeZone) : ''}
        onChange={(event) => {
          onChange(parseDateTimeInput(event.target.value, timeZone)?.toISOString() ?? null);
        }}
      />
      <p className="text-sm text-fg-muted">{t('timeZone', { timeZone })}</p>
    </div>
  );
}

function ResourceSetting({
  value,
  onChange,
  disabled,
  context,
  titles,
  kind,
  label,
}: FieldProps & {
  readonly kind: 'product' | 'collection' | 'page' | 'blog';
  readonly label: string;
}): JSX.Element {
  const t = useTranslations('admin.themes.settingsForm');
  const tLinks = useTranslations('admin.links');
  const [picking, setPicking] = useState(false);
  const id = typeof value === 'string' && value !== '' ? value : null;
  const title = id === null ? null : (titles.get(linkKey({ type: kind, id }) ?? '') ?? null);
  const picker = {
    api: context.api,
    storeId: context.storeId,
    open: picking,
    onOpenChange: setPicking,
    title: tLinks(`choose.${kind}`),
    chosen: new Set<string>(),
    confirmLabel: tLinks('choose.confirm'),
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm">
        {id === null
          ? tLinks(`choose.${kind}None`)
          : (title ?? tLinks('missing', { kind: tLinks(`kinds.${kind}`) }))}
      </p>
      <Button
        type="button"
        variant="secondary"
        disabled={disabled}
        onClick={() => {
          setPicking(true);
        }}
      >
        {id === null ? tLinks(`choose.${kind}`) : tLinks(`choose.${kind}Other`)}
      </Button>
      {id === null ? null : (
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          aria-label={t('removeOf', { label })}
          onClick={() => {
            onChange(null);
          }}
        >
          {t('remove')}
        </Button>
      )}
      {kind === 'product' ? (
        <ProductPicker
          {...picker}
          multiple={false}
          onConfirm={([product]) => {
            setPicking(false);
            if (product !== undefined) onChange(product.id);
          }}
        />
      ) : kind === 'page' || kind === 'blog' ? (
        <ContentPicker
          api={context.api}
          storeId={context.storeId}
          kind={kind}
          open={picking}
          onOpenChange={setPicking}
          onConfirm={(chosen) => {
            setPicking(false);
            onChange(chosen.id);
          }}
        />
      ) : (
        <CollectionPicker
          {...picker}
          onConfirm={([collection]) => {
            setPicking(false);
            if (collection !== undefined) onChange(collection.id);
          }}
        />
      )}
    </div>
  );
}

function ResourceListSetting({
  value,
  onChange,
  disabled,
  context,
  titles,
  kind,
  max,
  label,
}: FieldProps & {
  readonly kind: 'product' | 'collection';
  readonly max: number;
  readonly label: string;
}): JSX.Element {
  const t = useTranslations('admin.themes.settingsForm');
  const tLinks = useTranslations('admin.links');
  const [picking, setPicking] = useState(false);
  const ids = stringsOf(value);
  const titleOf = (id: string) =>
    titles.get(linkKey({ type: kind, id }) ?? '') ??
    tLinks('missing', { kind: tLinks(`kinds.${kind}`) });
  const move = (index: number, by: -1 | 1) => {
    const next = [...ids];
    const [moved] = next.splice(index, 1);
    if (moved === undefined) return;
    next.splice(index + by, 0, moved);
    onChange(next);
  };
  const add = (chosen: readonly { readonly id: string }[]) => {
    setPicking(false);
    onChange([...ids, ...chosen.map(({ id }) => id)].slice(0, max));
  };
  const picker = {
    api: context.api,
    storeId: context.storeId,
    open: picking,
    onOpenChange: setPicking,
    title: t(`add.${kind}`),
    chosen: new Set(ids),
    multiple: true,
  };
  return (
    <div className="flex flex-col gap-2">
      {ids.length === 0 ? (
        <p className="text-sm text-fg-muted">{t(`empty.${kind}`)}</p>
      ) : (
        <ol className="flex flex-col divide-y divide-border rounded-md border border-border">
          {ids.map((id, index) => (
            <li key={id} className="flex items-center gap-2 px-3 py-1.5">
              <span className="min-w-0 flex-1 truncate text-sm">{titleOf(id)}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={disabled || index === 0}
                aria-label={t('moveEarlier', { title: titleOf(id) })}
                onClick={() => {
                  move(index, -1);
                }}
              >
                <ArrowUpIcon aria-hidden className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={disabled || index === ids.length - 1}
                aria-label={t('moveLater', { title: titleOf(id) })}
                onClick={() => {
                  move(index, 1);
                }}
              >
                <ArrowDownIcon aria-hidden className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={disabled}
                aria-label={t('removeItem', { title: titleOf(id) })}
                onClick={() => {
                  onChange(ids.filter((other) => other !== id));
                }}
              >
                <XIcon aria-hidden className="size-4" />
              </Button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          disabled={disabled || ids.length >= max}
          aria-label={t('addTo', { label })}
          onClick={() => {
            setPicking(true);
          }}
        >
          {t(`add.${kind}`)}
        </Button>
        <p className="text-sm text-fg-muted">{t('listCount', { count: ids.length, max })}</p>
      </div>
      {kind === 'product' ? (
        <ProductPicker {...picker} onConfirm={add} />
      ) : (
        <CollectionPicker {...picker} onConfirm={add} />
      )}
    </div>
  );
}

/** The blocks of the store's apps (ADR-030), by the app and its name for the block. */
function AppBlockSetting({
  value,
  onChange,
  context,
  aria,
}: FieldProps & { readonly aria: Aria }): JSX.Element {
  const t = useTranslations('admin.themes.settingsForm');
  const apps = useQuery(appInstallationsQuery(context.api, context.storeId));
  const current = typeof value === 'string' ? value : '';
  const options = (apps.data?.data ?? []).flatMap((app) =>
    app.extensions.flatMap(({ handle, kind, name }) =>
      kind === 'block'
        ? [{ value: `${app.appId}/${handle}`, label: t('appBlockOf', { name, app: app.name }) }]
        : [],
    ),
  );
  // One whose app was uninstalled since is shown as such until another is chosen.
  const missing = current !== '' && apps.isSuccess && !options.some((o) => o.value === current);
  return (
    <ChoiceSelect
      {...aria}
      value={current}
      options={missing ? [...options, { value: current, label: t('missingAppBlock') }] : options}
      allowNone
      noneLabel={t(apps.isSuccess && options.length === 0 ? 'noAppBlocks' : 'noAppBlock')}
      onChange={onChange}
    />
  );
}

function MenuSetting({
  value,
  onChange,
  context,
  aria,
}: FieldProps & { readonly aria: Aria }): JSX.Element {
  const t = useTranslations('admin.themes.settingsForm');
  const menus = useQuery(menusQuery(context.api, context.storeId));
  const current = typeof value === 'string' ? value : '';
  const options = (menus.data?.data ?? []).map((menu) => ({ value: menu.id, label: menu.title }));
  // A menu deleted since it was chosen is shown as such until another is chosen.
  const missing = current !== '' && menus.isSuccess && !options.some((o) => o.value === current);
  return (
    <ChoiceSelect
      {...aria}
      value={current}
      options={missing ? [...options, { value: current, label: t('missingMenu') }] : options}
      allowNone
      noneLabel={t('noMenu')}
      onChange={onChange}
    />
  );
}
