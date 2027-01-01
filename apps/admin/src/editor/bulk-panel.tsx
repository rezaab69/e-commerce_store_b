// What can be done to everything that is chosen at once (P5-WP11), as one change to undo.
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import { Button } from '@sb/ui';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import type { StructureActions } from './structure-actions.ts';

export type Act = (run: (actions: StructureActions) => void) => void;

export function BulkPanel({
  chosen,
  act,
  editable,
  onSave,
}: {
  readonly chosen: readonly PreviewTarget[];
  readonly act: Act;
  readonly editable: boolean;
  /** Keeps the sections among them for later. */
  readonly onSave: (targets: readonly PreviewTarget[]) => void;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const sections = chosen.every(({ blockId }) => blockId === null);
  const groups: readonly (readonly (readonly [string, (actions: StructureActions) => void])[])[] = [
    [
      [
        t('moveUp'),
        (actions) => {
          actions.stepAll(chosen, -1);
        },
      ],
      [
        t('moveDown'),
        (actions) => {
          actions.stepAll(chosen, 1);
        },
      ],
      [
        t('duplicate'),
        (actions) => {
          actions.duplicateAll(chosen);
        },
      ],
      [
        t('copy'),
        (actions) => {
          actions.copy(chosen);
        },
      ],
    ],
    [
      [
        t('hide'),
        (actions) => {
          actions.setAllHidden(chosen, true);
        },
      ],
      [
        t('show'),
        (actions) => {
          actions.setAllHidden(chosen, false);
        },
      ],
      [
        t('lock'),
        (actions) => {
          actions.setAllLocked(chosen, true);
        },
      ],
      [
        t('unlock'),
        (actions) => {
          actions.setAllLocked(chosen, false);
        },
      ],
    ],
    [
      [
        t('pasteStyle'),
        (actions) => {
          actions.pasteStyle(chosen);
        },
      ],
      [
        t('resetStyle'),
        (actions) => {
          actions.resetStyle(chosen);
        },
      ],
    ],
    [
      [
        t('remove'),
        (actions) => {
          actions.removeAll(chosen);
        },
      ],
    ],
  ];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-base font-semibold">{t('chosen', { count: chosen.length })}</h2>
        <p className="text-sm text-fg-muted">{t('chosenHint')}</p>
      </div>
      {editable
        ? groups.map((group) => (
            <div key={group[0]?.[0]} className="grid grid-cols-2 gap-2">
              {group.map(([label, run]) => (
                <Button
                  key={label}
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    act(run);
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>
          ))
        : null}
      {editable && sections ? (
        <Button
          type="button"
          onClick={() => {
            onSave(chosen);
          }}
        >
          {t('saveForLater')}
        </Button>
      ) : null}
    </div>
  );
}
