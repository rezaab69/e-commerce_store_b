import { colorScheme } from '@sb/theme-base/kit';
import {
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  editableAttributes,
  s,
} from '@sb/theme-sdk';

import { PromiseIcon } from '../components/icons.tsx';

const promise = defineBlock({
  type: 'promise',
  name: 'blocks.promise.name',
  settings: {
    icon: s.select({
      label: 'blocks.promise.settings.icon',
      options: [
        { value: 'delivery', label: 'blocks.promise.settings.icons.delivery' },
        { value: 'returns', label: 'blocks.promise.settings.icons.returns' },
        { value: 'payment', label: 'blocks.promise.settings.icons.payment' },
        { value: 'help', label: 'blocks.promise.settings.icons.help' },
        { value: 'gift', label: 'blocks.promise.settings.icons.gift' },
        { value: 'quality', label: 'blocks.promise.settings.icons.quality' },
        { value: 'leaf', label: 'blocks.promise.settings.icons.leaf' },
        { value: 'measure', label: 'blocks.promise.settings.icons.measure' },
      ],
      default: 'delivery',
    }),
    promise: s.text({ label: 'blocks.promise.settings.promise', maxLength: 60 }),
    detail: s.text({ label: 'blocks.promise.settings.detail', maxLength: 140 }),
  },
});

/** What shoppers ask before they buy, answered in a line each. Only what the merchant wrote: the theme
 *  promises nothing in a store's name. */
export const promises = defineSection({
  type: 'promises',
  name: 'sections.promises.name',
  category: 'content',
  maxPerTemplate: 2,
  blocks: [promise],
  maxBlocks: 4,
  settings: { colorScheme: colorScheme() },
  presets: [
    {
      name: 'sections.promises.name',
      blocks: [
        {
          type: 'promise',
          settings: {
            icon: 'delivery',
            promise: 'placeholders.promiseShipping',
            detail: 'placeholders.promiseShippingText',
          },
        },
        {
          type: 'promise',
          settings: {
            icon: 'returns',
            promise: 'placeholders.promiseReturns',
            detail: 'placeholders.promiseReturnsText',
          },
        },
        {
          type: 'promise',
          settings: {
            icon: 'help',
            promise: 'placeholders.promiseSupport',
            detail: 'placeholders.promiseSupportText',
          },
        },
      ],
    },
  ],
  Component: ({ settings, blocks }) => {
    const written = blocks.filter(({ settings: own }) => own.promise !== null);
    return written.length === 0 ? null : (
      <section
        className="promises"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <ul className="page-width promises__list">
          {written.map((block) => (
            <li key={block.id}>
              <Block block={block} className="promises__one">
                <PromiseIcon name={block.settings.icon} />
                <div>
                  <p className="promises__promise" {...editable('promise')}>
                    {block.settings.promise}
                  </p>
                  {block.settings.detail === null ? null : (
                    <p {...editable('detail')}>{block.settings.detail}</p>
                  )}
                </div>
              </Block>
            </li>
          ))}
        </ul>
      </section>
    );
  },
  styles: css`
    .promises {
      border-block: 1px solid var(--c-line);
    }
    .promises__list {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
      gap: 1.5rem 2rem;
      margin-block: 0;
      padding-block: 2rem;
      list-style: none;
    }
    .promises__one {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 1rem;
    }
    .promises__one p {
      margin: 0;
      font-size: 0.9375rem;
    }
    .promises__one .promises__promise {
      font-family: var(--font-heading);
      font-size: 1.125rem;
    }
  `,
});
