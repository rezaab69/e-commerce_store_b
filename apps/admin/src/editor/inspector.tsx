// The inspector (UX §6.2; storefront §12.3; P5-WP3): the settings of what is selected, a section, a
// block or the theme itself, in the form built from its schema. A valid value goes into the
// document store, from which it is saved, and into the preview at once where the theme allows; an
// invalid one stays in its field with the reason, and is never saved.
import type { SettingsSchemaOf } from '@sb/contracts';
import type { EditorMessage, PreviewTarget } from '@sb/contracts/editor-bridge';
import {
  changeSetting,
  hasSources,
  settingPatch,
  stylePresetPatch,
  templateTypeOf,
  withStylePreset,
} from '@sb/theme-sdk/document';
import { Badge, Banner, Button, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { type JSX, memo, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { type AdminApi, metafieldDefinitionsQuery } from '../api.ts';
import { useDescribeProblem } from '../themes/describe-problem.ts';
import { SettingsForm } from '../themes/settings-form.tsx';
import { effectiveValues, settingProblem, type SettingValues } from '../themes/settings-values.ts';
import { StylePresets } from '../themes/style-presets.tsx';
import { type Act, BulkPanel } from './bulk-panel.tsx';
import type { CanvasStore } from './canvas-store.ts';
import { chosenOf, type EditorStore, THEME_SETTINGS } from './document-store.ts';
import type { Device } from './frame-layout.ts';
import {
  effectiveOf,
  isContinuous,
  previewMessage,
  refusedSettings,
  toStore,
} from './setting-changes.ts';
import type { ThemeText } from '../themes/theme-text.ts';
import { readTemplate, sameTarget, structureOf } from './structure.ts';
import { styleOf } from './style-changes.ts';
import { AdvancedPanel, StylePanel } from './style-panel.tsx';

export interface InspectorProps {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly editor: EditorStore;
  readonly text: ThemeText;
  /** `null` for the theme itself. */
  readonly selection: PreviewTarget | null;
  /** Why the part could not be saved, if it could not. */
  readonly failure: unknown;
  /** The sections the preview cannot show. */
  readonly failing: readonly PreviewTarget[];
  readonly editable: boolean;
  readonly canUpload: boolean;
  readonly send: (message: EditorMessage) => void;
  readonly canvas: CanvasStore;
  /** The screen the preview shows, which a look is for. */
  readonly device: Device;
  readonly onDevice: (device: Device) => void;
  readonly act: Act;
  readonly onSave: (targets: readonly PreviewTarget[]) => void;
}

const TABS = ['settings', 'style', 'advanced'] as const;
type Tab = (typeof TABS)[number];

/** With the document of the part that is selected; `undefined` until the API has answered. */
type LoadedProps = InspectorProps & { readonly document: unknown };

function isValues(value: unknown): value is SettingValues {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** It alone follows the document as its settings change, not the editor around it. */
export const Inspector = memo(function Inspector(props: InspectorProps): JSX.Element {
  const { editor, selection, text, editable } = props;
  const t = useTranslations('admin.editor');
  const part = selection?.template ?? THEME_SETTINGS;
  const document = useStore(editor, ({ parts }) => parts[part]?.document);
  const others = useStore(editor, (state) => state.others);
  // Stays as one element after another is selected, so that they can be styled in a row.
  const [tab, setTab] = useState<Tab>('settings');
  if (document === undefined) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (selection === null) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-base font-semibold">{t('themeSettings')}</h2>
          <p className="text-sm text-fg-muted">{t('themeSettingsHint')}</p>
        </div>
        <ReadOnly {...props} />
        {editable ? (
          <StylePresets
            theme={text.theme}
            messages={text.messages}
            values={effectiveValues(text.theme.settings, isValues(document) ? document : {})}
            onApply={(preset) => {
              applyStylePreset(props, preset);
            }}
          />
        ) : null}
        <Settings
          {...props}
          schema={text.theme.settings}
          stored={isValues(document) ? document : {}}
          path={['settings']}
        />
      </div>
    );
  }
  if (others.length > 0) {
    return (
      <BulkPanel
        chosen={chosenOf({ selection, others })}
        act={props.act}
        editable={editable}
        onSave={props.onSave}
      />
    );
  }
  return (
    <ElementInspector
      {...props}
      document={document}
      selection={selection}
      tab={tab}
      onTab={setTab}
    />
  );
});

/** A whole look as one change, so that one undo takes it back; shown at once but for its fonts. */
function applyStylePreset({ editor, text, send }: InspectorProps, preset: SettingValues): void {
  const schema = text.theme.settings;
  const document = editor.getState().parts[THEME_SETTINGS]?.document;
  const stored = isValues(document) ? document : {};
  const patch = stylePresetPatch(schema, stored, preset);
  if (patch === null || !editor.getState().change(THEME_SETTINGS, patch)) return;
  const look = effectiveValues(schema, withStylePreset(schema, stored, preset));
  for (const [key, descriptor] of Object.entries(schema)) {
    const message = previewMessage(null, key, descriptor, look[key]);
    if (message !== null) send(message);
  }
}

function ReadOnly({ editable }: Pick<InspectorProps, 'editable'>): JSX.Element | null {
  const t = useTranslations('admin.themes');
  return editable ? null : <Banner title={t('readOnly')} />;
}

function ElementInspector(
  props: LoadedProps & {
    readonly selection: PreviewTarget;
    readonly tab: Tab;
    readonly onTab: (tab: Tab) => void;
  },
): JSX.Element {
  const { document, selection, text, failing, tab, onTab, act } = props;
  const t = useTranslations('admin.editor');
  const section = structureOf(selection.template, document, text)?.find(
    ({ target }) => target.sectionId === selection.sectionId,
  );
  const block = section?.blocks.find(({ target }) => sameTarget(target, selection));
  const element = selection.blockId === null ? section : block;
  const stored = readTemplate(document)?.sections[selection.sectionId];
  if (section === undefined || element === undefined || stored === undefined) {
    return <p className="text-sm text-fg-muted">{t('elementGone')}</p>;
  }
  const { sectionId, blockId } = selection;
  const settings = blockId === null ? stored.settings : stored.blocks?.[blockId]?.settings;
  const schema = text.manifest[blockId === null ? 'sections' : 'blocks'][element.type]?.settings;
  const place = ['document', 'sections', sectionId];
  const editable = props.editable && !element.locked;
  const looks = { ...props, target: selection, disabled: !editable };
  const style = styleOf(document, selection);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-start gap-1">
        <h2 className="text-base font-semibold">{element.name}</h2>
        <p className="text-sm text-fg-muted">
          {block === undefined ? t('sectionIn') : t('blockIn', { section: section.name })}
        </p>
        {element.typeName === null ? null : (
          <p className="text-sm text-fg-muted">{t('typeIs', { type: element.typeName })}</p>
        )}
        {element.hidden ? <Badge>{t('hidden')}</Badge> : null}
      </div>
      {failing.some((target) => sameTarget(target, section.target)) ? (
        <Banner tone="danger" title={t('notShown')} description={t('notShownDescription')} />
      ) : null}
      <ReadOnly {...props} />
      {element.locked ? (
        <Banner
          title={t('lockedTitle')}
          description={t(element.ownLock ? 'lockedHint' : 'lockedBySection')}
          action={
            props.editable && element.ownLock ? (
              <Button
                variant="secondary"
                onClick={() => {
                  act((actions) => {
                    actions.setLocked(selection, false);
                  });
                }}
              >
                {t('unlock')}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      <div role="group" aria-label={t('tabs.label')} className="grid grid-cols-3 gap-1">
        {TABS.map((it) => (
          <Button
            key={it}
            type="button"
            variant={it === tab ? 'secondary' : 'ghost'}
            aria-pressed={it === tab}
            className="h-8 px-2 text-sm pointer-coarse:h-11"
            onClick={() => {
              onTab(it);
            }}
          >
            {t(`tabs.${it}`)}
          </Button>
        ))}
      </div>
      {tab === 'style' ? (
        <StylePanel key={JSON.stringify(selection)} {...looks} style={style} />
      ) : tab === 'advanced' ? (
        <AdvancedPanel key={JSON.stringify(selection)} {...looks} style={style} />
      ) : schema === undefined ? (
        <p className="text-sm text-fg-muted">{t('unknownType')}</p>
      ) : (
        <Settings
          key={JSON.stringify(selection)}
          {...props}
          editable={editable}
          schema={schema}
          stored={settings ?? {}}
          path={
            blockId === null ? [...place, 'settings'] : [...place, 'blocks', blockId, 'settings']
          }
        />
      )}
    </div>
  );
}

function Settings({
  api,
  storeId,
  editor,
  text,
  selection,
  failure,
  editable,
  canUpload,
  send,
  schema,
  stored,
  path,
}: InspectorProps & {
  readonly schema: SettingsSchemaOf;
  readonly stored: SettingValues;
  /** Where the settings are in a request, as the API names it in a refusal. */
  readonly path: readonly string[];
}): JSX.Element {
  const describe = useDescribeProblem();
  // Sections of a product's or a collection's page can show its custom data.
  const owner = selection === null ? null : (templateTypeOf(selection.template) ?? '');
  const definitions = useQuery({
    ...metafieldDefinitionsQuery(api, storeId),
    enabled: owner !== null && hasSources(owner),
  });
  const sources = definitions.data?.data.filter(({ ownerType }) => ownerType === owner) ?? [];
  // What a field shows instead of what is stored: a value that is not valid, or none yet where an
  // empty one stands for the default.
  const [drafts, setDrafts] = useState<SettingValues>({});
  const values = { ...effectiveValues(schema, stored), ...drafts };
  const errors = refusedSettings(failure, path);
  for (const [key, value] of Object.entries(drafts)) {
    const problem = schema[key] === undefined ? null : settingProblem(schema[key], value);
    if (problem !== null) errors[key] = describe(problem);
  }

  const keepDraft = (key: string, draft: { readonly value: unknown } | null) => {
    setDrafts((current) => {
      const others = Object.fromEntries(Object.entries(current).filter(([it]) => it !== key));
      return draft === null ? others : { ...others, [key]: draft.value };
    });
  };

  const change = (key: string, value: unknown) => {
    const descriptor = schema[key];
    if (descriptor === undefined) return;
    if (settingProblem(descriptor, value) !== null) {
      keepDraft(key, { value });
      return;
    }
    const kept = toStore(descriptor, value);
    const effective = effectiveOf(descriptor, kept);
    keepDraft(key, JSON.stringify(effective) === JSON.stringify(value) ? null : { value });

    // As the store has it now: several changes may come before this is rendered again.
    const part = selection?.template ?? THEME_SETTINGS;
    const document = editor.getState().parts[part]?.document;
    let patch = null;
    if (selection === null) {
      patch = settingPatch(isValues(document) ? document : {}, '', key, kept);
    } else {
      const template = readTemplate(document);
      if (template !== null) {
        patch = changeSetting(template, selection, key, kept)?.patch ?? null;
      }
    }
    if (patch === null) return;
    const run = isContinuous(descriptor) ? JSON.stringify([...path, key]) : undefined;
    if (!editor.getState().change(part, patch, run)) return;
    const message = previewMessage(selection, key, descriptor, effective);
    if (message !== null) send(message);
  };

  return (
    <div
      onBlur={() => {
        // A field left empty shows the default it stands for.
        setDrafts((current) => {
          const invalid = Object.entries(current).filter(
            ([key, value]) =>
              schema[key] !== undefined && settingProblem(schema[key], value) !== null,
          );
          return invalid.length === Object.keys(current).length
            ? current
            : Object.fromEntries(invalid);
        });
      }}
    >
      <SettingsForm
        schema={schema}
        values={values}
        onChange={change}
        errors={errors}
        disabled={!editable}
        context={{
          api,
          storeId,
          messages: text.messages,
          colorSchemes: text.theme.colorSchemes,
          canUpload,
          sources,
        }}
        headingLevel={3}
      />
    </div>
  );
}
