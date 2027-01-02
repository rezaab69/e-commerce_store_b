import { act, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  Button,
  Input,
  Label,
  NativeSelect,
  Radio,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../index.ts';

describe('Button', () => {
  it('is a button that submits no form unless told to', () => {
    render(
      <form>
        <Button>Save product</Button>
        <Button type="submit">Submit</Button>
      </form>,
    );
    expect(screen.getByRole('button', { name: 'Save product' }).getAttribute('type')).toBe(
      'button',
    );
    expect(screen.getByRole('button', { name: 'Submit' }).getAttribute('type')).toBe('submit');
  });

  it('styles each variant from tokens', () => {
    render(<Button variant="danger">Delete product</Button>);
    const { className } = screen.getByRole('button');
    expect(className).toContain('bg-danger');
    expect(className).toContain('text-on-danger');
    expect(className).toContain('pointer-coarse:h-11');
  });

  it('lets a later class override the variant', () => {
    render(<Button className="px-8">Save product</Button>);
    const { className } = screen.getByRole('button');
    expect(className).toContain('px-8');
    expect(className).not.toContain('px-4');
  });

  it('styles its child instead with asChild', () => {
    render(
      <Button asChild variant="secondary">
        <a href="/products">Products</a>
      </Button>,
    );
    const link = screen.getByRole('link', { name: 'Products' });
    expect(link.className).toContain('border-border-strong');
    expect(link.getAttribute('data-slot')).toBe('button');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('reports clicks, and none while disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Save product</Button>);
    await user.click(screen.getByRole('button'));
    rerender(
      <Button onClick={onClick} disabled>
        Save product
      </Button>,
    );
    await user.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('Input and Label', () => {
  it('are associated through the id', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Label htmlFor="title">Title</Label>
        <Input id="title" aria-invalid placeholder="Lamp" />
      </>,
    );
    const input = screen.getByLabelText('Title');
    expect(input).toBe(screen.getByRole('textbox'));
    expect(input.className).toContain('aria-invalid:border-danger');
    await user.type(input, 'Desk lamp');
    expect((input as HTMLInputElement).value).toBe('Desk lamp');
  });

  it('keeps an explicit type', () => {
    render(<Input aria-label="Email" type="email" />);
    expect(screen.getByRole('textbox', { name: 'Email' }).getAttribute('type')).toBe('email');
  });
});

describe('NativeSelect and Radio', () => {
  it('is the select of the browser, with the look of a field', async () => {
    const onChange = vi.fn();
    render(
      <>
        <Label htmlFor="status">Status</Label>
        <NativeSelect id="status" className="w-32" defaultValue="draft" onChange={onChange}>
          <option value="draft">Draft</option>
          <option value="active">Active</option>
        </NativeSelect>
      </>,
    );
    const select = screen.getByRole('combobox', { name: 'Status' });
    expect(select.className).toContain('border-border-strong');
    expect(select.parentElement?.className).toContain('w-32');
    await userEvent.selectOptions(select, 'Active');
    expect(onChange).toHaveBeenCalledOnce();
    expect((select as HTMLSelectElement).value).toBe('active');
  });

  it('chooses one of a group', async () => {
    render(
      <fieldset>
        <legend>Interval</legend>
        <label>
          <Radio name="interval" value="month" defaultChecked /> Monthly
        </label>
        <label>
          <Radio name="interval" value="year" /> Yearly
        </label>
      </fieldset>,
    );
    await userEvent.click(screen.getByText('Yearly'));
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Yearly' }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Monthly' }).checked).toBe(false);
  });
});

describe('Table', () => {
  it('is a semantic table', () => {
    render(
      <Table>
        <TableCaption>Products</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Title</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Lamp</TableCell>
            <TableCell>Active</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole('table', { name: 'Products' })).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Title',
      'Status',
    ]);
    expect(screen.getByRole('cell', { name: 'Lamp' }).className).toContain('px-3');
    expect(screen.getAllByRole('columnheader')[0]!.className).toContain('text-start');
  });

  it('can be focused while it is wider than its place, so that the keys scroll it', () => {
    let resized = (): void => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();

        constructor(callback: () => void) {
          resized = callback;
        }
      },
    );
    const { container } = render(<Table />);
    const place = container.querySelector('[data-slot="table-container"]')!;
    const width = vi.spyOn(place, 'scrollWidth', 'get').mockReturnValue(900);
    vi.spyOn(place, 'clientWidth', 'get').mockReturnValue(400);
    act(() => {
      resized();
    });
    expect(place.getAttribute('tabindex')).toBe('0');
    width.mockReturnValue(400);
    act(() => {
      resized();
    });
    expect(place.hasAttribute('tabindex')).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('Skeleton', () => {
  it('is hidden from assistive technology', () => {
    const { container } = render(<Skeleton className="h-4 w-32" />);
    const skeleton = container.firstElementChild!;
    expect(skeleton.getAttribute('aria-hidden')).toBe('true');
    expect(skeleton.className).toContain('motion-safe:animate-pulse');
    expect(skeleton.className).toContain('w-32');
  });
});
