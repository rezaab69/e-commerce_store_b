import { zodResolver } from '@hookform/resolvers/zod';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { type JSX, useState } from 'react';
import { useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  BulkActionBar,
  Button,
  CheckboxField,
  DataTable,
  dataTableColumns,
  Form,
  Pagination,
  type PickerItem,
  ResourcePicker,
  type RowSelectionState,
  TextareaField,
} from '../index.ts';

interface Lamp {
  readonly id: string;
  readonly title: string;
  readonly price: number;
}

const LAMPS: readonly Lamp[] = [
  { id: 'a', title: 'Desk lamp', price: 30 },
  { id: 'b', title: 'Floor lamp', price: 90 },
];

const columns = dataTableColumns<Lamp>();
const COLUMNS = [
  columns.accessor('title', {
    header: 'Title',
    cell: (cell) => <a href="#x">{cell.getValue()}</a>,
  }),
  columns.accessor('price', { header: 'Price' }),
];

function Lamps({
  onOpen,
  initial = {},
}: {
  readonly onOpen: (lamp: Lamp) => void;
  readonly initial?: RowSelectionState;
}): JSX.Element {
  const [selected, setSelected] = useState<RowSelectionState>(initial);
  return (
    <>
      <DataTable
        data={LAMPS}
        columns={COLUMNS}
        getRowId={({ id }) => id}
        caption="Lamps"
        onOpenRow={onOpen}
        selection={{
          selected,
          onChange: setSelected,
          rowLabel: (lamp) => `Select ${lamp.title}`,
          pageLabel: 'Select all on this page',
        }}
      />
      <output>{Object.keys(selected).sort().join(',')}</output>
    </>
  );
}

describe('DataTable', () => {
  it('shows the rows given, selects them one by one or by page, and opens a clicked row', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<Lamps onOpen={onOpen} />);

    const table = screen.getByRole('table', { name: 'Lamps' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
      // The first names its checkbox where the rows are cards, and only there.
    ).toEqual(['Select all on this page', 'Title', 'Price']);
    await user.click(screen.getByRole('checkbox', { name: 'Select Floor lamp' }));
    expect(screen.getByRole('status').textContent).toBe('b');
    const page = screen.getByRole<HTMLInputElement>('checkbox', {
      name: 'Select all on this page',
    });
    expect(page.indeterminate).toBe(true);
    await user.click(page);
    expect(screen.getByRole('status').textContent).toBe('a,b');
    await user.click(page);
    expect(screen.getByRole('status').textContent).toBe('');
    expect(onOpen).not.toHaveBeenCalled();

    await user.click(screen.getByRole('cell', { name: '90' }));
    expect(onOpen).toHaveBeenCalledWith(LAMPS[1]);
    await user.click(screen.getByRole('link', { name: 'Desk lamp' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('puts the figures of the columns named at the end, under their heading', () => {
    render(
      <DataTable
        data={LAMPS}
        columns={COLUMNS}
        getRowId={({ id }) => id}
        caption="Lamps"
        endColumns={['price']}
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'Price' }).className).toContain('text-end');
    expect(screen.getByRole('cell', { name: '90' }).className).toContain('text-end');
    expect(screen.getByRole('cell', { name: 'Desk lamp' }).className).not.toContain('text-end');
  });

  it('makes a card of a row: its name, what is beside it, the rest under their heads', () => {
    render(
      <DataTable
        data={LAMPS}
        columns={COLUMNS}
        getRowId={({ id }) => id}
        caption="Lamps"
        card={{ inline: ['price'] }}
      />,
    );
    const price = screen.getByRole('cell', { name: '90' });
    expect(price.style.order).toBe('2');
    expect(price.textContent).toBe('90');
  });

  it('names a value that stands on a line of its own in the card, for the eye alone', () => {
    render(<DataTable data={LAMPS} columns={COLUMNS} getRowId={({ id }) => id} caption="Lamps" />);
    const price = screen.getByRole('cell', { name: '90' });
    expect(price.textContent).toBe('Price90');
  });

  it('leaves a hidden column out of the card, and in the table', () => {
    render(
      <DataTable
        data={LAMPS}
        columns={COLUMNS}
        getRowId={({ id }) => id}
        caption="Lamps"
        card={{ hidden: ['price'] }}
      />,
    );
    expect(screen.getByRole('cell', { name: '90' }).className).toContain('@max-2xl:hidden');
    // Cards are laid out without the table's own display: the roles say what they are.
    expect(screen.getByRole('table').getAttribute('role')).toBe('table');
  });

  it('works without selection or row opening', () => {
    render(<DataTable data={[]} columns={COLUMNS} getRowId={({ id }) => id} caption="Lamps" />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getAllByRole('row')).toHaveLength(1);
  });
});

describe('Pagination and the bulk action bar', () => {
  it('moves between pages, and hides when there is only one', async () => {
    const user = userEvent.setup();
    const onNext = vi.fn();
    const props = {
      label: 'Pages of lamps',
      previousLabel: 'Previous',
      nextLabel: 'Next',
      onPrevious: vi.fn(),
      onNext,
    };
    const { rerender } = render(<Pagination {...props} hasPrevious={false} hasNext />);
    const navigation = screen.getByRole('navigation', { name: 'Pages of lamps' });
    expect(
      within(navigation).getByRole<HTMLButtonElement>('button', { name: 'Previous' }).disabled,
    ).toBe(true);
    await user.click(within(navigation).getByRole('button', { name: 'Next' }));
    expect(onNext).toHaveBeenCalledOnce();

    rerender(<Pagination {...props} hasPrevious={false} hasNext={false} />);
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('says what is selected and offers its actions and a way out', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    render(
      <BulkActionBar summary="2 selected" clearLabel="Clear selection" onClear={onClear}>
        <Button>Archive</Button>
      </BulkActionBar>,
    );
    const bar = screen.getByRole('region', { name: '2 selected' });
    expect(within(bar).getByRole('button', { name: 'Archive' })).toBeTruthy();
    await user.click(within(bar).getByRole('button', { name: 'Clear selection' }));
    expect(onClear).toHaveBeenCalledOnce();
  });
});

const PICKER_LABELS = {
  search: 'Search lamps',
  confirm: (count: number) => `Add ${String(count)}`,
  cancel: 'Cancel',
  empty: 'No lamps found',
  loading: 'Loading lamps',
  loadMore: 'Show more',
};

const ITEMS: readonly PickerItem[] = [
  { id: 'a', title: 'Desk lamp', description: 'Brass' },
  { id: 'b', title: 'Floor lamp', thumbnailUrl: 'https://img.example/b.jpg' },
  { id: 'c', title: 'Lantern', disabled: true },
];

function Picker({
  multiple,
  onConfirm,
  items = ITEMS,
  loading = false,
  layout,
  initialSelected,
}: {
  readonly multiple: boolean;
  readonly onConfirm: (ids: readonly string[]) => void;
  readonly items?: readonly PickerItem[];
  readonly loading?: boolean;
  readonly layout?: 'list' | 'grid';
  readonly initialSelected?: readonly string[];
}): JSX.Element {
  const [open, setOpen] = useState(true);
  const [search, setSearch] = useState('');
  const onLoadMore = vi.fn();
  return (
    <ResourcePicker
      open={open}
      onOpenChange={setOpen}
      title="Choose lamps"
      description="Pick from the catalog."
      labels={PICKER_LABELS}
      search={search}
      onSearchChange={setSearch}
      items={items.filter(({ title }) => title.toLowerCase().includes(search.toLowerCase()))}
      loading={loading}
      hasMore
      onLoadMore={onLoadMore}
      multiple={multiple}
      onConfirm={onConfirm}
      {...(layout === undefined ? {} : { layout })}
      {...(initialSelected === undefined ? {} : { initialSelected })}
      extra={<p>Upload more</p>}
    />
  );
}

describe('ResourcePicker', () => {
  it('searches, chooses several in the order chosen, and confirms them at once', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Picker multiple onConfirm={onConfirm} />);

    const dialog = screen.getByRole('dialog', { name: 'Choose lamps' });
    expect(within(dialog).getByText('Upload more')).toBeTruthy();
    expect(
      within(dialog).getByRole<HTMLInputElement>('checkbox', { name: /Lantern/ }).disabled,
    ).toBe(true);
    await user.click(within(dialog).getByRole('checkbox', { name: /Floor lamp/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Desk lamp/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Desk lamp/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Desk lamp/ }));
    await user.type(within(dialog).getByLabelText('Search lamps'), 'zz');
    expect(within(dialog).getByText('No lamps found')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Add 2' }));

    expect(onConfirm).toHaveBeenCalledWith(['b', 'a']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('chooses one, in a grid, starting from the current choice', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Picker multiple={false} layout="grid" initialSelected={['a']} onConfirm={onConfirm} />);

    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Desk lamp/ }).checked).toBe(true);
    await user.click(screen.getByRole('radio', { name: /Floor lamp/ }));
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Desk lamp/ }).checked).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    await user.click(screen.getByRole('button', { name: 'Add 1' }));
    expect(onConfirm).toHaveBeenCalledWith(['b']);
  });

  it('shows that it is loading, and can be left without choosing', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Picker multiple items={[]} loading onConfirm={onConfirm} />);

    expect(screen.getByRole('status', { name: 'Loading lamps' })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add 0' }).disabled).toBe(true);
    await user.click(screen.getAllByRole('button', { name: 'Cancel' })[0]!);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

const schema = z.object({ note: z.string().min(1), taxable: z.boolean() });

function NoteForm({
  onSubmit,
}: {
  readonly onSubmit: (values: z.output<typeof schema>) => void;
}): JSX.Element {
  const form = useForm<z.input<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { note: '', taxable: true },
  });
  return (
    <Form
      form={form}
      describeError={(_name, error) => error.message ?? ''}
      onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
    >
      <TextareaField name="note" label="Note" description="Only staff see it." />
      <CheckboxField name="taxable" label="Charge tax" description="Most products are taxed." />
      <Button type="submit">Save</Button>
    </Form>
  );
}

describe('TextareaField and CheckboxField', () => {
  it('edit their values in the form, labelled and described', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<NoteForm onSubmit={onSubmit} />);

    const note = screen.getByLabelText('Note');
    expect(note.getAttribute('aria-describedby')).not.toBeNull();
    const taxable = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Charge tax' });
    expect(taxable.checked).toBe(true);
    expect(screen.getByText('Most products are taxed.').id).toBe(
      taxable.getAttribute('aria-describedby'),
    );
    await user.type(note, 'Fragile');
    await user.click(taxable);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSubmit).toHaveBeenCalledWith({ note: 'Fragile', taxable: false }, expect.anything());
  });
});
