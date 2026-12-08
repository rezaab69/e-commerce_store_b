import { render, renderHook, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DirectionProvider,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ToastProvider,
  useToast,
} from '../index.ts';

describe('Select', () => {
  function LanguageSelect({
    onValueChange,
  }: {
    onValueChange: (value: string) => void;
  }): JSX.Element {
    return (
      <>
        <Label htmlFor="language">Language</Label>
        <Select defaultValue="en" onValueChange={onValueChange}>
          <SelectTrigger id="language">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="en">English</SelectItem>
            <SelectItem value="de">German</SelectItem>
          </SelectContent>
        </Select>
      </>
    );
  }

  it('is labelled and changes its value when an option is chosen', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<LanguageSelect onValueChange={onValueChange} />);

    const trigger = screen.getByRole('combobox', { name: 'Language' });
    expect(trigger.textContent).toContain('English');
    await user.click(trigger);
    await user.click(await screen.findByRole('option', { name: 'German' }));

    expect(onValueChange).toHaveBeenCalledWith('de');
    expect(trigger.textContent).toContain('German');
  });

  it('opens from the keyboard', async () => {
    const user = userEvent.setup();
    render(<LanguageSelect onValueChange={vi.fn()} />);

    screen.getByRole('combobox').focus();
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('listbox')).toBeTruthy();
  });
});

describe('Dialog', () => {
  it('moves focus in, closes on Escape and returns focus to its trigger', async () => {
    const user = userEvent.setup();
    render(
      <Dialog>
        <DialogTrigger asChild>
          <Button variant="danger">Delete product</Button>
        </DialogTrigger>
        <DialogContent closeLabel="Close">
          <DialogHeader>
            <DialogTitle>Delete product?</DialogTitle>
            <DialogDescription>This cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">Cancel</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    const trigger = screen.getByRole('button', { name: 'Delete product' });
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Delete product?' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes from its close button', async () => {
    const user = userEvent.setup();
    render(
      <Dialog defaultOpen>
        <DialogContent closeLabel="Close" aria-describedby={undefined}>
          <DialogTitle>Details</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Toast', () => {
  function SaveButton({ tone }: { tone?: 'success' | 'danger' }): JSX.Element {
    const toast = useToast();
    return (
      <Button
        onClick={() => {
          toast({
            title: 'Product saved',
            ...(tone === undefined ? {} : { tone }),
            ...(tone === 'danger' ? { description: 'Try again.' } : {}),
          });
        }}
      >
        Save product
      </Button>
    );
  }

  function toasts(): Element[] {
    return [...document.querySelectorAll('[data-slot="toast"]')];
  }

  it('shows a toast and dismisses it from its close button', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider
        closeLabel="Dismiss"
        regionLabel="Notifications ({hotkey})"
        toastLabel="Notification"
      >
        <SaveButton tone="success" />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Save product' }));
    await waitFor(() => {
      expect(toasts()).toHaveLength(1);
    });
    expect(toasts()[0]!.textContent).toContain('Product saved');
    expect(toasts()[0]!.className).toContain('border-success');

    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => {
      expect(toasts()).toHaveLength(0);
    });
  });

  it('describes what to do next and swipes towards the inline end', async () => {
    const user = userEvent.setup();
    render(
      <DirectionProvider dir="rtl">
        <ToastProvider
          closeLabel="Dismiss"
          regionLabel="Notifications ({hotkey})"
          toastLabel="Notification"
        >
          <SaveButton tone="danger" />
        </ToastProvider>
      </DirectionProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Save product' }));
    await waitFor(() => {
      expect(toasts()).toHaveLength(1);
    });
    expect(toasts()[0]!.textContent).toContain('Try again.');
    expect(toasts()[0]!.getAttribute('data-swipe-direction')).toBe('left');
  });

  it('names the region with its hotkey and announces each toast as a notification', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider
        closeLabel="Dismiss"
        regionLabel="Notifications ({hotkey})"
        toastLabel="Notification"
      >
        <SaveButton tone="success" />
      </ToastProvider>,
    );

    expect(screen.getByRole('region', { name: 'Notifications (F8)' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Save product' }));
    await waitFor(() => {
      // Radix announces each toast in a live region of its own, outside the viewport.
      expect(document.querySelector('[role="status"]')?.textContent).toBe(
        'Notification Product saved',
      );
    });
    expect(document.body.textContent).not.toContain('{hotkey}');
  });

  it('needs a provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderHook(() => useToast())).toThrow(/ToastProvider/);
  });
});
