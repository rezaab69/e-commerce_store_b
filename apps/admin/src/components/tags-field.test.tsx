import { Form } from '@sb/ui';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';

import { LocaleProvider } from '../i18n/locale-provider.tsx';
import { TagsField } from './tags-field.tsx';

function Example({ onSave }: { readonly onSave: (tags: string) => void }): JSX.Element {
  const form = useForm({ defaultValues: { tags: 'linen, summer' } });
  return (
    <Form
      form={form}
      describeError={(message) => message}
      onSubmit={(event) =>
        void form.handleSubmit(({ tags }) => {
          onSave(tags);
        })(event)
      }
    >
      <TagsField name="tags" label="Tags" />
      <button type="submit">Save</button>
      <button
        type="button"
        onClick={() => {
          form.reset();
        }}
      >
        Discard
      </button>
      <output>{form.formState.isDirty ? 'changed' : 'same'}</output>
    </Form>
  );
}

const setup = () => {
  const onSave = vi.fn<(tags: string) => void>();
  render(
    <LocaleProvider>
      <Example onSave={onSave} />
    </LocaleProvider>,
  );
  const shown = () => screen.queryAllByRole('listitem').map((item) => item.textContent);
  return { onSave, shown, user: userEvent.setup(), field: () => screen.getByLabelText('Tags') };
};

describe('the field for tags', () => {
  it('shows a chip for each, and takes one away', async () => {
    const { onSave, shown, user, field } = setup();
    expect(shown()).toEqual(['linen', 'summer']);
    await user.click(screen.getByRole('button', { name: 'Remove tag linen' }));
    expect(shown()).toEqual(['summer']);
    expect(document.activeElement).toBe(field());
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith('summer');
  });

  it('makes chips at a comma, by Enter and on leaving, each tag once', async () => {
    const { onSave, shown, user, field } = setup();
    await user.type(field(), 'new, Linen, hand made{Enter}');
    expect(shown()).toEqual(['linen', 'summer', 'new', 'hand made']);
    // Enter took the tag, and did not send the form.
    expect(onSave).not.toHaveBeenCalled();
    await user.type(field(), 'چرم،دست‌دوز');
    expect(field()).toHaveProperty('value', 'دست‌دوز');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith('linen, summer, new, hand made, چرم, دست‌دوز');
  });

  it('keeps what is half written, and goes back when the form does', async () => {
    const { shown, user, field } = setup();
    await user.type(field(), 'summ');
    expect(shown()).toEqual(['linen', 'summer']);
    await user.type(field(), 'er');
    // The same as a tag there is already: that one stays in sight.
    expect(shown()).toEqual(['linen', 'summer']);
    await user.clear(field());
    await user.type(field(), '{Backspace}');
    expect(shown()).toEqual(['linen']);
    expect(screen.getByRole('status').textContent).toBe('changed');
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(shown()).toEqual(['linen', 'summer']);
    expect(field()).toHaveProperty('value', '');
  });
});
