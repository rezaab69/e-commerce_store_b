import {
  css,
  currentStore,
  defineSection,
  editable,
  editableAttributes,
  Image,
  RichText,
  s,
  themeSettings,
} from '@sb/theme-sdk';
import { STORE_PASSWORD_FORM } from '@sb/theme-sdk/client';

import type { settings as globalSettings } from '../global-settings.ts';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/**
 * What visitors see of a store that is not open yet (TEN-007): its name, a few words, and a field
 * for those who have the password. The page has no header or footer, and works without a script.
 */
export const mainPassword = defineSection({
  type: 'main-password',
  name: 'sections.mainPassword.name',
  templates: ['password'],
  maxPerTemplate: 1,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'settings.text', maxLength: 1_000 }),
    colorScheme: colorScheme(),
  },
  presets: [{ name: 'sections.mainPassword.name' }],
  Component: ({ settings, route, section }) => {
    const store = currentStore();
    const logo = themeSettings<typeof globalSettings>().logo ?? null;
    const isWrong = route.searchParams[STORE_PASSWORD_FORM.refusedParameter] !== undefined;
    const field = `password-${section.id}`;
    return (
      <section
        className="password-page"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="password-page__inner">
          <h1 className="password-page__store">
            {logo === null ? (
              store.name
            ) : (
              <Image image={{ ...logo, alt: logo.alt || store.name }} sizes="12rem" priority />
            )}
          </h1>
          <h2 {...editable('heading')}>{settings.heading ?? t('password.heading')}</h2>
          {settings.text === null ? (
            <p>{t('password.text')}</p>
          ) : (
            <RichText html={settings.text} className="rte" setting="text" />
          )}
          <form className="password-page__form" action={STORE_PASSWORD_FORM.action} method="post">
            <div className="field">
              <label className="field__label" htmlFor={field}>
                {t('password.label')}
              </label>
              <input
                className="input"
                id={field}
                name={STORE_PASSWORD_FORM.field}
                type="password"
                autoComplete="off"
                required
                aria-invalid={isWrong || undefined}
                aria-describedby={isWrong ? `${field}-error` : undefined}
              />
              {isWrong ? (
                <p id={`${field}-error`} role="alert" className="password-page__error">
                  {t('password.wrong')}
                </p>
              ) : null}
            </div>
            <button type="submit" className="button">
              {t('password.enter')}
            </button>
          </form>
        </div>
      </section>
    );
  },
  styles: css`
    .password-page {
      display: grid;
      place-items: center;
      min-block-size: 100vh;
      padding: var(--gutter);
    }
    .password-page__inner {
      display: grid;
      gap: 1rem;
      justify-items: center;
      inline-size: min(100%, 28rem);
      text-align: center;
    }
    .password-page__inner > * {
      margin: 0;
    }
    .password-page__store img {
      max-inline-size: 12rem;
    }
    .password-page__form {
      display: grid;
      gap: 1rem;
      inline-size: 100%;
      margin-block-start: 1rem;
      text-align: start;
    }
    .password-page__error {
      margin: 0;
      padding-inline-start: 0.5rem;
      border-inline-start: 0.25rem solid currentColor;
      font-weight: 600;
    }
  `,
});
