'use client';
// Predictive search (SFR-005; P3.7.3): the search field offers products and collections as the
// shopper types. It is the WAI-ARIA combobox pattern with a listbox popup: the arrow keys move
// through the suggestions while focus stays in the field, Enter opens the one chosen or, with none
// chosen, submits the search as the plain form does, and Escape closes the list, then clears the
// field. Without JavaScript the field is a plain search field of its form. The text arrives from
// the server in the store's language; the suggestions come from `usePredictiveSearch`, ready to
// show.
import { type SuggestedProduct, usePredictiveSearch } from '@sb/theme-sdk/client';
import { type JSX, type KeyboardEvent, useId, useState } from 'react';

export interface PredictiveSearchLabels {
  readonly label: string;
  readonly placeholder: string;
  readonly suggestions: string;
  readonly products: string;
  readonly collections: string;
  readonly viewAll: string;
  readonly unavailable: string;
}

interface Option {
  readonly id: string;
  /** Where choosing it goes; `null` submits the search. */
  readonly href: string | null;
}

function Thumbnail({ image }: { readonly image: SuggestedProduct['image'] }): JSX.Element {
  return image === null ? (
    <span className="suggestions__thumbnail" aria-hidden="true" />
  ) : (
    // The title beside it names the suggestion; the picture adds nothing to read out.
    <img
      className="suggestions__thumbnail"
      src={image.url}
      width={image.width}
      height={image.height}
      alt=""
      loading="lazy"
      decoding="async"
    />
  );
}

export function PredictiveSearchField({
  name,
  defaultValue,
  labels,
}: {
  readonly name: string;
  readonly defaultValue: string;
  readonly labels: PredictiveSearchLabels;
}): JSX.Element {
  const id = useId();
  const listId = `${id}-list`;
  const [query, setQuery] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const state = usePredictiveSearch(query);
  const suggestions =
    state.status === 'ready'
      ? state.suggestions
      : state.status === 'loading'
        ? state.previous
        : null;

  const options: Option[] =
    suggestions === null
      ? []
      : [
          ...suggestions.products.map((product, index) => ({
            id: `${id}-p${String(index)}`,
            href: product.href,
          })),
          ...suggestions.collections.map((collection, index) => ({
            id: `${id}-c${String(index)}`,
            href: collection.href,
          })),
          { id: `${id}-all`, href: null },
        ];
  const expanded = open && (options.length > 1 || state.status === 'unavailable');
  const activeOption = expanded && active !== null ? options[active] : undefined;

  function choose(option: Option, form: HTMLFormElement | null): void {
    setOpen(false);
    if (option.href === null) form?.requestSubmit();
    else window.location.assign(option.href);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    const last = options.length - 1;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (options.length === 0) return;
        event.preventDefault();
        setOpen(true);
        const down = event.key === 'ArrowDown';
        setActive((current) =>
          current === null || !expanded
            ? down
              ? 0
              : last
            : down
              ? current === last
                ? 0
                : current + 1
              : current === 0
                ? last
                : current - 1,
        );
        return;
      }
      case 'Enter':
        if (activeOption !== undefined) {
          event.preventDefault();
          choose(activeOption, event.currentTarget.form);
        }
        return;
      case 'Escape':
        event.preventDefault();
        if (expanded) {
          setOpen(false);
          setActive(null);
        } else {
          setQuery('');
        }
        return;
      default:
    }
  }

  let index = 0;
  const optionProps = (option: Option | undefined) => {
    const position = index;
    index += 1;
    return {
      id: option?.id,
      role: 'option' as const,
      'aria-selected': active === position,
      className: 'suggestions__option',
      onMouseDown: (event: { preventDefault: () => void }) => {
        // Keeps focus in the field, so the list does not close before the click.
        event.preventDefault();
      },
      onClick: (event: { currentTarget: HTMLElement }) => {
        if (option !== undefined) choose(option, event.currentTarget.closest('form'));
      },
    };
  };

  return (
    <div className="predictive-search">
      <label className="field__label" htmlFor={id}>
        {labels.label}
      </label>
      <input
        className="input"
        id={id}
        type="search"
        name={name}
        value={query}
        placeholder={labels.placeholder}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={activeOption?.id}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setActive(null);
        }}
        onFocus={() => {
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          setActive(null);
        }}
        onKeyDown={onKeyDown}
      />
      <div className="suggestions" hidden={!expanded}>
        {state.status === 'unavailable' ? (
          <p className="suggestions__notice" aria-hidden="true">
            {labels.unavailable}
          </p>
        ) : null}
        <div
          id={listId}
          role="listbox"
          aria-label={labels.suggestions}
          className="suggestions__list"
        >
          {suggestions === null || suggestions.products.length === 0 ? null : (
            <ul role="group" aria-labelledby={`${id}-products`}>
              <li role="presentation" className="suggestions__heading" id={`${id}-products`}>
                {labels.products}
              </li>
              {suggestions.products.map((product, position) => (
                <li key={product.href} {...optionProps(options[position])}>
                  <Thumbnail image={product.image} />
                  <span className="suggestions__title">{product.title}</span>
                  <span className="suggestions__price">{product.price}</span>
                </li>
              ))}
            </ul>
          )}
          {suggestions === null || suggestions.collections.length === 0 ? null : (
            <ul role="group" aria-labelledby={`${id}-collections`}>
              <li role="presentation" className="suggestions__heading" id={`${id}-collections`}>
                {labels.collections}
              </li>
              {suggestions.collections.map((collection, position) => (
                <li
                  key={collection.href}
                  {...optionProps(options[suggestions.products.length + position])}
                >
                  <span className="suggestions__title">{collection.title}</span>
                </li>
              ))}
            </ul>
          )}
          {options.length === 0 ? null : (
            <div {...optionProps(options.at(-1))}>
              <span className="suggestions__title">{labels.viewAll}</span>
            </div>
          )}
        </div>
      </div>
      <p className="visually-hidden" role="status">
        {!open
          ? ''
          : state.status === 'ready'
            ? state.suggestions.announcement
            : state.status === 'unavailable'
              ? labels.unavailable
              : ''}
      </p>
    </div>
  );
}
