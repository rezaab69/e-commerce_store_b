import { type JSX, type ReactNode, useId, useState } from 'react';

import { Button } from './button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './dialog.tsx';
import { Input, Label } from './input.tsx';

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Names the object and the action: "Remove Bob from Northwind Lamps?" */
  readonly title: string;
  /** The consequence (UX §5). */
  readonly description: ReactNode;
  /** Names the action: "Remove member". */
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly closeLabel: string;
  readonly onConfirm: () => void;
  readonly tone?: 'primary' | 'danger';
  /** While the action runs: the buttons are disabled and the dialog stays open. */
  readonly pending?: boolean;
  /**
   * For irreversible actions on important objects: the name to type before the action is
   * enabled, with the label of the field that asks for it.
   */
  readonly typeToConfirm?: { readonly value: string; readonly label: string };
}

/**
 * Confirms a destructive action (UX §5): names the object and the consequence; the confirming
 * button names the action, and "Cancel" comes first, before it.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  closeLabel,
  onConfirm,
  tone = 'danger',
  pending = false,
  typeToConfirm,
}: ConfirmDialogProps): JSX.Element {
  const [typed, setTyped] = useState('');
  const nameId = useId();
  const confirmed = typeToConfirm === undefined || typed === typeToConfirm.value;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (!next) setTyped('');
        onOpenChange(next);
      }}
    >
      <DialogContent closeLabel={closeLabel} role="alertdialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {typeToConfirm === undefined ? null : (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={nameId}>{typeToConfirm.label}</Label>
            <Input
              id={nameId}
              autoComplete="off"
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value);
              }}
            />
          </div>
        )}
        <DialogFooter>
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {cancelLabel}
          </Button>
          <Button
            variant={tone}
            disabled={pending || !confirmed}
            aria-busy={pending}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
