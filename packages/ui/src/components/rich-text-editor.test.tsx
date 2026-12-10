import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { type JSX, useState } from 'react';
import { describe, expect, it } from 'vitest';

import { RichTextEditor, type RichTextLabels } from '../rich-text.ts';

const LABELS: RichTextLabels = {
  toolbar: 'Formatting',
  bold: 'Bold',
  italic: 'Italic',
  heading2: 'Heading',
  heading3: 'Subheading',
  bulletList: 'Bulleted list',
  orderedList: 'Numbered list',
  link: 'Link',
  unlink: 'Remove link',
  undo: 'Undo',
  redo: 'Redo',
  linkTitle: 'Add a link',
  linkDescription: 'Where the link leads.',
  linkAddress: 'Address',
  linkApply: 'Apply',
  linkCancel: 'Cancel',
  linkInvalid: 'Enter a web address.',
};

function Description({
  initial,
  disabled = false,
}: {
  readonly initial: string;
  readonly disabled?: boolean;
}): JSX.Element {
  const [html, setHtml] = useState(initial);
  return (
    <>
      <RichTextEditor
        value={html}
        onChange={setHtml}
        label="Description"
        labels={LABELS}
        disabled={disabled}
        invalid
        describedBy="help"
      />
      <output data-testid="html">{html}</output>
      <button
        type="button"
        onClick={() => {
          setHtml('<p>Reset</p>');
        }}
      >
        Reset
      </button>
    </>
  );
}

function editorOf(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Description' });
}

/** Selects the whole document, as a person would with the keyboard. */
async function selectAll(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(editorOf());
  await user.keyboard('{Control>}a{/Control}');
}

describe('RichTextEditor', () => {
  it('is a labelled multi-line text box with a formatting toolbar', () => {
    render(<Description initial="<p>Warm light</p>" />);
    const editor = editorOf();
    expect(editor.getAttribute('aria-multiline')).toBe('true');
    expect(editor.getAttribute('aria-describedby')).toBe('help');
    expect(editor.getAttribute('aria-invalid')).toBe('true');
    const toolbar = screen.getByRole('toolbar', { name: 'Formatting' });
    const buttons = within(toolbar).getAllByRole('button');
    // One tab stop for the whole toolbar.
    expect(buttons.filter((button) => button.tabIndex === 0)).toHaveLength(1);
    expect(within(toolbar).getByRole<HTMLButtonElement>('button', { name: 'Undo' }).disabled).toBe(
      true,
    );
  });

  it('formats the selection and reports the HTML', async () => {
    const user = userEvent.setup();
    render(<Description initial="<p>Warm light</p>" />);

    await selectAll(user);
    await user.click(screen.getByRole('button', { name: 'Bold' }));
    await waitFor(() => {
      expect(screen.getByTestId('html').textContent).toBe('<p><strong>Warm light</strong></p>');
    });
    expect(screen.getByRole('button', { name: 'Bold' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Bulleted list' }));
    expect(screen.getByTestId('html').textContent).toBe(
      '<ul><li><p><strong>Warm light</strong></p></li></ul>',
    );
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByTestId('html').textContent).toBe('<p><strong>Warm light</strong></p>');
  });

  it('links the selection to an address it accepts, and removes the link', async () => {
    const user = userEvent.setup();
    render(<Description initial="<p>Our story</p>" />);

    await selectAll(user);
    await user.click(screen.getByRole('button', { name: 'Link' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a link' });
    await user.type(within(dialog).getByLabelText('Address'), 'javascript:alert(1)');
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(within(dialog).getByText('Enter a web address.')).toBeTruthy();
    await user.clear(within(dialog).getByLabelText('Address'));
    await user.type(within(dialog).getByLabelText('Address'), '/pages/about');
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));

    expect(screen.getByTestId('html').textContent).toBe(
      '<p><a href="/pages/about">Our story</a></p>',
    );
    await selectAll(user);
    await user.click(screen.getByRole('button', { name: 'Remove link' }));
    expect(screen.getByTestId('html').textContent).toBe('<p>Our story</p>');
  });

  it('moves through the toolbar with the arrow keys', async () => {
    const user = userEvent.setup();
    render(<Description initial="" />);
    const toolbar = screen.getByRole('toolbar', { name: 'Formatting' });

    act(() => {
      within(toolbar).getByRole('button', { name: 'Bold' }).focus();
    });
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(within(toolbar).getByRole('button', { name: 'Italic' }));
    // Undo, redo and removing a link are disabled in an empty document: the keys pass over them.
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(document.activeElement).toBe(within(toolbar).getByRole('button', { name: 'Link' }));
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(within(toolbar).getByRole('button', { name: 'Link' }));
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(within(toolbar).getByRole('button', { name: 'Bold' }));
    await user.keyboard('x');
    expect(document.activeElement).toBe(within(toolbar).getByRole('button', { name: 'Bold' }));
  });

  it('takes a value set from outside, and reports an empty document as empty', async () => {
    const user = userEvent.setup();
    render(<Description initial="<p>Old</p>" />);

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      expect(editorOf().textContent).toBe('Reset');
    });
    await selectAll(user);
    await user.keyboard('{Backspace}');
    expect(screen.getByTestId('html').textContent).toBe('');
  });

  it('cannot be edited while disabled', () => {
    render(<Description initial="<p>Fixed</p>" disabled />);
    expect(editorOf().getAttribute('contenteditable')).toBe('false');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Bold' }).disabled).toBe(true);
  });

  it('closes the link dialog without a change', async () => {
    const user = userEvent.setup();
    render(<Description initial="<p>Text</p>" />);
    await user.click(screen.getByRole('button', { name: 'Link' }));
    await user.click(
      within(screen.getByRole('dialog')).getAllByRole('button', {
        name: 'Cancel',
      })[0]!,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('html').textContent).toBe('<p>Text</p>');
  });
});
