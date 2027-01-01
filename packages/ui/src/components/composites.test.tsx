import { zodResolver } from '@hookform/resolvers/zod';
import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { type JSX, useState } from 'react';
import { useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  DangerZone,
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Form,
  LoadingState,
  Page,
  PageHeader,
  SaveBar,
  SelectField,
  TextField,
} from '../index.ts';

describe('PageHeader', () => {
  it('is the page’s heading, with its description and actions', () => {
    render(
      <PageHeader
        title="Staff"
        description="People who help run the store."
        back={<a href="/settings">Settings</a>}
        actions={<Button>Invite staff</Button>}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Staff' })).toBeTruthy();
    expect(screen.getByText('People who help run the store.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Invite staff' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Settings' })).toBeTruthy();
  });

  it('leaves out what it is not given', () => {
    const { container } = render(<PageHeader title="Home" />);
    expect(container.querySelectorAll('p')).toHaveLength(0);
  });
});

describe('SaveBar', () => {
  it('appears with unsaved changes; discards, and submits its form', async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => {
      event.preventDefault();
    });
    const { rerender } = render(
      <>
        <form id="settings" onSubmit={onSubmit} />
        <SaveBar
          visible={false}
          message="Unsaved changes"
          discardLabel="Discard"
          saveLabel="Save"
          onDiscard={onDiscard}
          form="settings"
        />
      </>,
    );
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();

    rerender(
      <>
        <form id="settings" onSubmit={onSubmit} />
        <SaveBar
          visible
          message="Unsaved changes"
          discardLabel="Discard"
          saveLabel="Save"
          onDiscard={onDiscard}
          form="settings"
        />
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('disables both buttons while saving', () => {
    render(
      <SaveBar
        visible
        saving
        message="Unsaved changes"
        discardLabel="Discard"
        saveLabel="Save"
        onDiscard={vi.fn()}
        form="settings"
      />,
    );
    for (const name of ['Discard', 'Save']) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
    }
  });
});

describe('ConfirmDialog', () => {
  function Remove({
    onConfirm,
    pending = false,
    typeToConfirm,
  }: {
    onConfirm: () => void;
    pending?: boolean;
    typeToConfirm?: { value: string; label: string };
  }): JSX.Element {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button
          onClick={() => {
            setOpen(true);
          }}
        >
          Remove Bob
        </Button>
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title="Remove Bob?"
          description="Bob can no longer open this store."
          confirmLabel="Remove member"
          cancelLabel="Cancel"
          closeLabel="Close"
          onConfirm={onConfirm}
          pending={pending}
          {...(typeToConfirm === undefined ? {} : { typeToConfirm })}
        />
      </>
    );
  }

  it('names the object and consequence, and confirms with the named action', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Remove onConfirm={onConfirm} />);

    await user.click(screen.getByRole('button', { name: 'Remove Bob' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Remove Bob?' });
    expect(dialog.textContent).toContain('Bob can no longer open this store.');
    await user.click(screen.getByRole('button', { name: 'Remove member' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('closes on Cancel without confirming', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Remove onConfirm={onConfirm} />);

    await user.click(screen.getByRole('button', { name: 'Remove Bob' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('asks for the name before an irreversible action', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Remove onConfirm={onConfirm} typeToConfirm={{ value: 'Bob', label: 'Type Bob' }} />);

    await user.click(screen.getByRole('button', { name: 'Remove Bob' }));
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Remove member' });
    expect(confirm.disabled).toBe(true);
    await user.type(screen.getByLabelText('Type Bob'), 'Bob');

    expect(confirm.disabled).toBe(false);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Remove Bob' }));
    expect(screen.getByLabelText<HTMLInputElement>('Type Bob').value).toBe('');
  });

  it('stays open while the action runs', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Remove onConfirm={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Remove Bob' }));
    rerender(<Remove onConfirm={vi.fn()} pending />);

    await user.keyboard('{Escape}');

    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });
});

describe('states', () => {
  it('EmptyState says what to do first', () => {
    render(
      <EmptyState
        icon={<svg />}
        title="No staff yet"
        description="Invite people to help."
        action={<Button>Invite staff</Button>}
      />,
    );
    expect(screen.getByText('No staff yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Invite staff' })).toBeTruthy();
  });

  it('EmptyState has a picture of its own when nothing says it better', () => {
    const { container } = render(<EmptyState variant="inset" title="Nothing here" />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('DangerZone is a named part of the page with the one way in', () => {
    render(
      <DangerZone title="Close store" action={<Button variant="danger-outline">Close</Button>}>
        <p>Nobody can buy any more.</p>
      </DangerZone>,
    );
    const zone = screen.getByRole('region', { name: 'Close store' });
    expect(zone.textContent).toContain('Nobody can buy any more.');
    expect(screen.getByRole('heading', { level: 2, name: 'Close store' })).toBeTruthy();
  });

  it('Page has the width of its kind', () => {
    const { rerender } = render(<Page>Orders</Page>);
    expect(screen.getByText('Orders').getAttribute('data-width')).toBe('full');
    rerender(<Page width="form">Orders</Page>);
    expect(screen.getByText('Orders').getAttribute('data-width')).toBe('form');
  });

  it('a danger Banner is an alert, the others a status', () => {
    const { rerender } = render(
      <Banner tone="danger" title="Could not save" description="Try again." />,
    );
    expect(screen.getByRole('alert').textContent).toContain('Could not save');
    rerender(
      <Banner tone="warning" title="Almost at your limit" action={<Button>Upgrade</Button>} />,
    );
    expect(screen.getByRole('status').getAttribute('data-tone')).toBe('warning');
    rerender(<Banner title="Note" />);
    expect(screen.getByRole('status').getAttribute('data-tone')).toBe('info');
  });

  it('LoadingState is busy and named', () => {
    const { rerender } = render(<LoadingState label="Loading staff" />);
    const status = screen.getByRole('status', { name: 'Loading staff' });
    expect(status.getAttribute('aria-busy')).toBe('true');
    expect(status.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(3);
    rerender(
      <LoadingState label="Loading staff">
        <p>custom</p>
      </LoadingState>,
    );
    expect(screen.getByText('custom')).toBeTruthy();
  });

  it('Badge carries its tone', () => {
    render(<Badge tone="warning">Trial</Badge>);
    expect(screen.getByText('Trial').getAttribute('data-tone')).toBe('warning');
  });
});

describe('menus and drawer', () => {
  it('a dropdown menu offers its items and reports the choice', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const onSelect = vi.fn();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button>Northwind</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Stores</DropdownMenuLabel>
          <DropdownMenuRadioGroup value="a" onValueChange={onValueChange}>
            <DropdownMenuRadioItem value="a">Northwind</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="b">Southwind</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onSelect}>Create store</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );

    await user.click(screen.getByRole('button', { name: 'Northwind' }));
    expect(
      screen.getByRole('menuitemradio', { name: 'Northwind' }).getAttribute('aria-checked'),
    ).toBe('true');
    await user.click(screen.getByRole('menuitemradio', { name: 'Southwind' }));
    expect(onValueChange).toHaveBeenCalledWith('b');

    await user.click(screen.getByRole('button', { name: 'Northwind' }));
    await user.click(screen.getByRole('menuitem', { name: 'Create store' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('a drawer opens as a dialog and closes from its button', async () => {
    const user = userEvent.setup();
    render(
      <Drawer>
        <DrawerTrigger asChild>
          <Button>Menu</Button>
        </DrawerTrigger>
        <DrawerContent closeLabel="Close menu" aria-describedby={undefined}>
          <DrawerTitle>Navigation</DrawerTitle>
        </DrawerContent>
      </Drawer>,
    );

    await user.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('dialog', { name: 'Navigation' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('form fields', () => {
  const schema = z.object({
    email: z.email(),
    unit: z.enum(['kg', 'lb']),
    address: z.object({ city: z.string().min(1) }),
  });

  function ContactForm({
    onSave,
  }: {
    onSave: (values: z.output<typeof schema>) => void;
  }): JSX.Element {
    const form = useForm({
      resolver: zodResolver(schema),
      defaultValues: { email: '', unit: 'kg', address: { city: '' } } as z.input<typeof schema>,
    });
    return (
      <Form
        form={form}
        onSubmit={(event) => void form.handleSubmit(onSave)(event)}
        describeError={(name, error) => `${name}: ${error.type}`}
      >
        <TextField
          name="email"
          label="Contact email"
          type="email"
          description="Customers write here."
        />
        <SelectField
          name="unit"
          label="Weight unit"
          placeholder="Choose"
          options={[
            { value: 'kg', label: 'Kilograms' },
            { value: 'lb', label: 'Pounds' },
          ]}
        />
        <TextField name="address.city" label="City" />
        <Button type="submit">Save</Button>
      </Form>
    );
  }

  it('labels each control and describes it', () => {
    render(<ContactForm onSave={vi.fn()} />);
    const email = screen.getByLabelText('Contact email');
    expect(email.getAttribute('type')).toBe('email');
    const help = document.getElementById(email.getAttribute('aria-describedby') ?? '');
    expect(help?.textContent).toBe('Customers write here.');
    expect(screen.getByRole('combobox', { name: 'Weight unit' }).textContent).toContain(
      'Kilograms',
    );
  });

  it('shows the described error under each invalid field, tied to it', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<ContactForm onSave={onSave} />);

    await user.type(screen.getByLabelText('Contact email'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const email = screen.getByLabelText('Contact email');
    await waitFor(() => {
      expect(email.getAttribute('aria-invalid')).toBe('true');
    });
    const ids = (email.getAttribute('aria-describedby') ?? '').split(' ');
    expect(document.getElementById(ids[0] ?? '')?.textContent).toBe('email: invalid_format');
    expect(screen.getByText('address.city: too_small')).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('submits valid values, with the chosen option', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<ContactForm onSave={onSave} />);

    await user.type(screen.getByLabelText('Contact email'), 'shop@example.com');
    await user.click(screen.getByRole('combobox', { name: 'Weight unit' }));
    await user.click(await screen.findByRole('option', { name: 'Pounds' }));
    await user.type(screen.getByLabelText('City'), 'Berlin');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        { email: 'shop@example.com', unit: 'lb', address: { city: 'Berlin' } },
        expect.anything(),
      );
    });
  });
});
