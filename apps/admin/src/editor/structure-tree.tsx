// The structure pane (UX §6.2): the sections of the header group, the page's template and the
// footer group in order, each with its blocks. Selecting one outlines it in the preview.
import { type ManifestStructure, TemplateStructure } from '@sb/contracts';
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import { Badge, cn, Skeleton } from '@sb/ui';
import { type JSX, useEffect, useRef } from 'react';
import { useTranslations } from 'use-intl';

import { labelOf } from '../themes/settings-values.ts';
import { type EditorPart, FOOTER_GROUP, HEADER_GROUP } from './document-store.ts';

export interface ThemeText {
  readonly manifest: ManifestStructure;
  readonly messages: Readonly<Record<string, unknown>>;
}

interface StructureBlock {
  readonly target: PreviewTarget;
  readonly name: string;
  readonly hidden: boolean;
}

export interface StructureSection extends StructureBlock {
  readonly blocks: readonly StructureBlock[];
}

/** A template's sections as the tree shows them, named by the theme; `null` when unreadable. */
export function structureOf(
  template: string,
  document: unknown,
  { manifest, messages }: ThemeText,
): StructureSection[] | null {
  const parsed = TemplateStructure.safeParse(document);
  if (!parsed.success) return null;
  const { sections, order } = parsed.data;
  // A type the theme no longer has keeps its own name.
  const nameIn = (definitions: Readonly<Record<string, { name: string }>>, type: string) =>
    labelOf(messages, definitions[type]?.name ?? type);
  return order.flatMap((sectionId) => {
    const section = sections[sectionId];
    if (section === undefined) return [];
    const blocks = (section.blockOrder ?? []).flatMap((blockId): StructureBlock[] => {
      const block = section.blocks?.[blockId];
      return block === undefined
        ? []
        : [
            {
              target: { template, sectionId, blockId },
              name: nameIn(manifest.blocks, block.type),
              hidden: block.disabled ?? false,
            },
          ];
    });
    return [
      {
        target: { template, sectionId, blockId: null },
        name: nameIn(manifest.sections, section.type),
        hidden: section.disabled ?? false,
        blocks,
      },
    ];
  });
}

export function sameTarget(a: PreviewTarget | null, b: PreviewTarget | null): boolean {
  return a?.template === b?.template && a?.sectionId === b?.sectionId && a?.blockId === b?.blockId;
}

function StructureItem({
  item,
  selected,
  onSelect,
  className,
}: {
  readonly item: StructureBlock;
  readonly selected: boolean;
  readonly onSelect: (target: PreviewTarget) => void;
  readonly className?: string;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Selected by a click in the preview, it may be out of sight here.
  useEffect(() => {
    if (selected) buttonRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={() => {
        onSelect(item.target);
      }}
      className={cn(
        'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-surface-sunken aria-[current=true]:bg-accent aria-[current=true]:text-on-accent pointer-coarse:min-h-11',
        className,
      )}
    >
      <span className="truncate">{item.name}</span>
      {item.hidden ? <Badge>{t('hidden')}</Badge> : null}
    </button>
  );
}

function StructureGroup({
  title,
  template,
  part,
  text,
  selection,
  onSelect,
}: {
  readonly title: string;
  readonly template: string;
  readonly part: EditorPart | undefined;
  readonly text: ThemeText;
  readonly selection: PreviewTarget | null;
  readonly onSelect: (target: PreviewTarget) => void;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const id = `structure-${template.replaceAll('.', '-')}`;
  const sections = part === undefined ? undefined : structureOf(template, part.document, text);
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="px-2 text-xs font-semibold text-fg-muted">
        {title}
      </h3>
      {sections === undefined ? (
        <Skeleton className="h-16 w-full" />
      ) : sections === null || sections.length === 0 ? (
        <p className="px-2 text-sm text-fg-muted">
          {sections === null ? t('unreadable') : t('empty')}
        </p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {sections.map((section) => (
            <li key={section.target.sectionId}>
              <StructureItem
                item={section}
                selected={sameTarget(section.target, selection)}
                onSelect={onSelect}
              />
              {section.blocks.length === 0 ? null : (
                <ul className="ms-3 flex flex-col gap-0.5 border-s border-border ps-1">
                  {section.blocks.map((block) => (
                    <li key={block.target.blockId}>
                      <StructureItem
                        item={block}
                        selected={sameTarget(block.target, selection)}
                        onSelect={onSelect}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function StructureTree({
  parts,
  template,
  templateName,
  text,
  selection,
  onSelect,
}: {
  readonly parts: Readonly<Record<string, EditorPart>>;
  /** The template of the page in the preview, and what it is called. */
  readonly template: string;
  readonly templateName: string;
  readonly text: ThemeText;
  readonly selection: PreviewTarget | null;
  readonly onSelect: (target: PreviewTarget | null) => void;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const shared = { text, selection, onSelect };
  return (
    <div className="flex flex-col gap-4">
      <StructureGroup
        title={t('headerGroup')}
        template={HEADER_GROUP}
        part={parts[HEADER_GROUP]}
        {...shared}
      />
      <StructureGroup title={templateName} template={template} part={parts[template]} {...shared} />
      <StructureGroup
        title={t('footerGroup')}
        template={FOOTER_GROUP}
        part={parts[FOOTER_GROUP]}
        {...shared}
      />
      <div className="border-t border-border pt-2">
        <button
          type="button"
          aria-current={selection === null ? 'true' : undefined}
          onClick={() => {
            onSelect(null);
          }}
          className="w-full rounded-md px-2 py-2 text-start text-sm font-medium hover:bg-surface-sunken aria-[current=true]:bg-accent aria-[current=true]:text-on-accent pointer-coarse:min-h-11"
        >
          {t('themeSettings')}
        </button>
      </div>
    </div>
  );
}
