import type { SettingsSchemaOf } from '@sb/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type JSX, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { CARE_FIELD, COLLECTION, fakeApi, IDS, MEDIA, PRODUCT } from '../../test/fake-api.ts';
import type { AppInstallation } from '../api.ts';
import { LocaleProvider } from '../i18n/locale-provider.tsx';
import { SettingsForm } from './settings-form.tsx';
import { effectiveValues, settingProblem, type SettingValues } from './settings-values.ts';

/** One setting of every kind P3 edits (P3.6.3). */
const SCHEMA: SettingsSchemaOf = {
  heading: { kind: 'text', label: 'Heading', maxLength: 40, info: 'help.heading' },
  intro: { kind: 'textarea', label: 'Intro', maxLength: 400 },
  body: { kind: 'richtext', label: 'Body', maxLength: 2000 },
  embed: { kind: 'html', label: 'Embed', maxLength: 2000 },
  css: { kind: 'css', label: 'Own CSS', maxLength: 2000 },
  columns: { kind: 'number', label: 'Columns', min: 1, max: 4, step: 1 },
  gap: { kind: 'range', label: 'Gap', min: 0, max: 40, step: 4, unit: 'px', default: 8 },
  sticky: { kind: 'checkbox', label: 'Sticky', default: false },
  size: {
    kind: 'segmented',
    label: 'Size',
    options: [
      { value: 'small', label: 'Small' },
      { value: 'large', label: 'Large' },
    ],
    default: 'small',
  },
  scheme: { kind: 'color_scheme', label: 'Scheme', default: 'default' },
  font: { kind: 'font', label: 'Font', default: 'inter' },
  spacing: { kind: 'spacing', label: 'Spacing', default: 'md' },
  endsAt: { kind: 'date_time', label: 'Ends at' },
  image: { kind: 'image', label: 'Image' },
  video: { kind: 'video_url', label: 'Video' },
  link: { kind: 'link', label: 'Button link' },
  product: { kind: 'product', label: 'Product' },
  collection: { kind: 'collection', label: 'Collection' },
  page: { kind: 'page', label: 'Page' },
  appBlock: { kind: 'app_block', label: 'Block of an app' },
  collections: { kind: 'collection_list', label: 'Collections', max: 2 },
};

function Harness({
  initial,
  onValues,
  schemes = ['default', 'inverse'],
}: {
  readonly initial: SettingValues;
  readonly onValues: (values: SettingValues) => void;
  readonly schemes?: readonly string[] | null;
}): JSX.Element {
  const [values, setValues] = useState(() => effectiveValues(SCHEMA, initial));
  return (
    <SettingsForm
      schema={SCHEMA}
      values={values}
      onChange={(key, value) => {
        setValues((current) => {
          const next = { ...current, [key]: value };
          onValues(next);
          return next;
        });
      }}
      errors={{ heading: 'Too long.' }}
      disabled={false}
      context={{
        api: API,
        storeId: IDS.store,
        messages: { help: { heading: 'Shown at the top.' }, colorSchemes: { inverse: 'Dark' } },
        colorSchemes: schemes,
        canUpload: false,
        sources: SOURCES,
      }}
    />
  );
}

const definition = (key: string, name: string, type: (typeof CARE_FIELD)['type']) => ({
  ...CARE_FIELD,
  id: `mfd_${key}`,
  key,
  name,
  type,
});
const SOURCES = [
  CARE_FIELD,
  definition('watts', 'Watts', 'number'),
  { ...definition('secret', 'Secret', 'text'), isVisible: false },
];

const APP = {
  appId: 'app_01h455vb4pex5vsknk084sn02q',
  name: 'Sizes',
  extensions: [
    { kind: 'block', handle: 'guide', name: 'Size guide' },
    { kind: 'pixel', handle: 'ads', name: 'Ads' },
  ],
} as AppInstallation;

const API = fakeApi({
  getMedia: () => Promise.resolve(MEDIA),
  listAppInstallations: () => Promise.resolve({ data: [APP] }),
});

function renderForm(initial: SettingValues = {}, schemes?: readonly string[] | null) {
  const onValues = vi.fn<(values: SettingValues) => void>();
  const user = userEvent.setup();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <LocaleProvider>
        <Harness
          initial={initial}
          onValues={onValues}
          {...(schemes === undefined ? {} : { schemes })}
        />
      </LocaleProvider>
    </QueryClientProvider>,
  );
  const last = () => onValues.mock.lastCall?.[0] ?? {};
  return { user, last };
}

describe('the settings form (P3.6.3)', () => {
  it('edits text, numbers, choices and tokens, with help and problems wired to the field', async () => {
    const { user, last } = renderForm();

    const heading = screen.getByRole('textbox', { name: 'Heading' });
    expect(heading.getAttribute('aria-describedby')).toMatch(/-info .*-error$/);
    expect(screen.getByText('Shown at the top.')).toBeTruthy();
    expect(heading.getAttribute('aria-invalid')).toBe('true');
    await user.type(heading, 'Hi');
    await user.type(screen.getByLabelText('Intro'), 'Welcome');
    await user.type(screen.getByLabelText('Embed'), '<b>');
    await user.type(screen.getByLabelText('Columns'), '3');
    await user.click(screen.getByLabelText('Sticky'));
    await user.click(screen.getByRole('radio', { name: 'Large' }));
    await user.click(screen.getByRole('radio', { name: 'XL' }));
    // A font of the curated catalog (P3.8.5).
    expect(screen.getByRole('combobox', { name: 'Font' }).textContent).toBe('Inter');
    await user.click(screen.getByRole('combobox', { name: 'Font' }));
    await user.click(await screen.findByRole('option', { name: 'The device’s serif' }));
    await user.type(screen.getByLabelText('Video'), 'https://youtu.be/x');

    expect(last()).toMatchObject({
      heading: 'Hi',
      intro: 'Welcome',
      embed: '<b>',
      columns: 3,
      sticky: true,
      size: 'large',
      spacing: 'xl',
      font: 'system-serif',
      video: 'https://youtu.be/x',
    });
    await user.clear(screen.getByLabelText('Columns'));
    expect(last()).toMatchObject({ columns: null });
    expect(screen.getByRole('slider', { name: 'Gap' }).getAttribute('aria-valuetext')).toBe('8px');
    expect(screen.getByRole('combobox', { name: 'Scheme' }).textContent).toBe('default');
  });

  it('chooses a page, and keeps a time in the store’s time zone (P5-WP6)', async () => {
    const { user, last } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Choose a page' }));
    const picker = await screen.findByRole('dialog', { name: 'Choose a page' });
    await user.click(await within(picker).findByText('About us'));
    await user.click(within(picker).getByRole('button', { name: 'Choose' }));
    expect(last()).toMatchObject({ page: IDS.page });
    expect(await screen.findByText('In the time zone Europe/Berlin.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Ends at'), { target: { value: '2026-12-31T18:00' } });
    expect(last()).toMatchObject({ endsAt: '2026-12-31T17:00:00.000Z' });
    fireEvent.change(screen.getByLabelText('Ends at'), { target: { value: '' } });
    expect(last()).toMatchObject({ endsAt: null });
  });

  it('chooses a block of the store’s apps, and says when one is gone (ADR-030)', async () => {
    const { user, last } = renderForm({ appBlock: `${APP.appId}/older` });
    const select = screen.getByRole('combobox', { name: 'Block of an app' });
    await vi.waitFor(() => {
      expect(select.textContent).not.toBe('');
    });
    await user.click(select);
    // A pixel is no block.
    expect(screen.queryByRole('option', { name: /Ads/ })).toBeNull();
    await user.click(await screen.findByRole('option', { name: /Size guide.*Sizes/ }));
    expect(last()).toMatchObject({ appBlock: `${APP.appId}/guide` });
  });

  it('refuses CSS that may not be used, with its reason', () => {
    const problem = settingProblem(SCHEMA.css!, '@import "x.css";');
    expect(problem).toEqual({ code: 'css_not_allowed', construct: '@import' });
    expect(settingProblem(SCHEMA.css!, '.a { color: red }')).toBeNull();
    expect(settingProblem(SCHEMA.css!, 'a'.repeat(3_000))).toMatchObject({
      code: 'too_long',
    });
  });

  it('takes a color scheme as text when the theme names none', () => {
    renderForm({}, null);
    expect(screen.getByLabelText<HTMLInputElement>('Scheme').value).toBe('default');
  });

  it('chooses a product, a collection and a link, and shows them by title', async () => {
    const { user, last } = renderForm({ image: { mediaId: IDS.media, alt: 'Lamp' } });

    await user.click(screen.getByRole('button', { name: 'Choose a product' }));
    let picker = await screen.findByRole('dialog', { name: 'Choose a product' });
    await user.click(await within(picker).findByText(PRODUCT.title));
    await user.click(within(picker).getByRole('button', { name: 'Choose' }));
    expect(last()).toMatchObject({ product: IDS.product });
    expect(await screen.findByText(PRODUCT.title)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Choose a collection' }));
    picker = await screen.findByRole('dialog', { name: 'Choose a collection' });
    await user.click(await within(picker).findByText(COLLECTION.title));
    await user.click(within(picker).getByRole('button', { name: 'Choose' }));
    expect(last()).toMatchObject({ collection: IDS.collection });

    await user.click(screen.getByRole('button', { name: 'Choose link' }));
    const dialog = await screen.findByRole('dialog', { name: 'Button link' });
    expect(within(dialog).queryByLabelText('Title')).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: 'Search' }));
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(last()).toMatchObject({ link: { type: 'search' } });
    expect(screen.getByText('Search', { selector: 'p' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Remove Product' }));
    expect(last()).toMatchObject({ product: null });
  });

  it('keeps a list of collections in order, up to its maximum', async () => {
    const { user, last } = renderForm({ collections: [IDS.collection, IDS.automatedCollection] });

    expect(await screen.findByText(COLLECTION.title)).toBeTruthy();
    expect(screen.getByText('2 of at most 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add to Collections' })).toHaveProperty(
      'disabled',
      true,
    );
    await user.click(screen.getByRole('button', { name: `Move ${COLLECTION.title} later` }));
    expect(last()).toMatchObject({ collections: [IDS.automatedCollection, IDS.collection] });
    await user.click(screen.getByRole('button', { name: `Remove ${COLLECTION.title}` }));
    expect(last()).toMatchObject({ collections: [IDS.automatedCollection] });
  });

  it('shows the chosen image, edits its alt text and removes it', async () => {
    const { user, last } = renderForm({ image: { mediaId: IDS.media, alt: 'Lamp' } });

    const alt = await screen.findByLabelText('Alt text');
    await user.clear(alt);
    expect(last()).toMatchObject({ image: { mediaId: IDS.media } });
    await user.type(alt, 'Desk lamp');
    expect(last()).toMatchObject({ image: { mediaId: IDS.media, alt: 'Desk lamp' } });
    await user.click(screen.getByRole('button', { name: 'Remove Image' }));
    expect(last()).toMatchObject({ image: null });
    expect(screen.getByRole('button', { name: 'Choose image' })).toBeTruthy();
  });
});

describe('a setting that shows custom data (CAT-010, P6.8.1)', () => {
  it('names one of the fields that fit, and goes back to a value of its own', async () => {
    const { user, last } = renderForm({ heading: 'Hello' });
    await user.click(screen.getByRole('button', { name: 'Show custom data: Heading' }));
    // Text can show a number too; what shoppers cannot see is not offered.
    expect((await screen.findAllByRole('menuitem')).map(({ textContent }) => textContent)).toEqual([
      'Care',
      'Watts',
    ]);
    await user.click(screen.getByRole('menuitem', { name: 'Care' }));
    expect(last()).toMatchObject({ heading: { metafield: 'care' } });
    const heading = screen.getByRole('group', { name: 'Heading' });
    expect(within(heading).getByText('Shows “Care”')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Heading' })).toBeNull();

    await user.click(within(heading).getByRole('button', { name: 'Use a fixed value: Heading' }));
    expect(last()).toMatchObject({ heading: '' });
    expect(screen.getByRole('textbox', { name: 'Heading' })).toBeTruthy();
  });

  it('says when the field is gone, and offers none where none fits', () => {
    renderForm({ columns: { metafield: 'gone' } });
    const columns = screen.getByRole('group', { name: 'Columns' });
    expect(within(columns).getByText('Shows “gone”')).toBeTruthy();
    expect(within(columns).getByText(/no such field/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show custom data: Sticky' })).toBeNull();
  });
});
