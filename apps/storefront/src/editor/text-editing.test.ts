// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type EditRequest, startTextEditing, textOf } from './text-editing.ts';

const onText = vi.fn();
let element: HTMLElement;
const REQUEST: EditRequest = {
  type: 'edit',
  target: { template: 'index', sectionId: 'hero', blockId: null },
  setting: 'heading',
  value: 'Welcome',
  multiline: false,
  maxLength: null,
};
const type = (html: string) => {
  element.innerHTML = html;
  element.dispatchEvent(new Event('input'));
};
const press = (key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  element.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  onText.mockClear();
  document.body.innerHTML = '<h2 style="color: red">Old</h2>';
  element = document.querySelector('h2') as HTMLElement;
});

describe('editing a text in place (P5-WP11)', () => {
  it('tells what is typed, and the end of it', () => {
    startTextEditing(element, REQUEST, onText);
    expect(element.textContent).toBe('Welcome');
    expect(element.hasAttribute('contenteditable')).toBe(true);
    type('Hello<br>');
    expect(onText).toHaveBeenLastCalledWith('Hello', false);
    expect(press('Enter').defaultPrevented).toBe(true);
    expect(onText).toHaveBeenLastCalledWith('Hello', true);
    expect(element.hasAttribute('contenteditable')).toBe(false);
    expect(element.getAttribute('style')).toBe('color: red');
    press('Enter');
    expect(onText).toHaveBeenCalledTimes(2);
  });

  it('gives back what was there on Escape', () => {
    startTextEditing(element, REQUEST, onText);
    type('Hello');
    press('Escape', { isComposing: true });
    expect(onText).toHaveBeenLastCalledWith('Hello', false);
    press('Escape');
    expect(onText).toHaveBeenLastCalledWith('Welcome', true);
  });

  it('keeps lines only where the setting has them, and its length', () => {
    startTextEditing(element, REQUEST, onText);
    type('One<br>two');
    expect(onText).toHaveBeenLastCalledWith('One two', false);
    press('Escape');
    startTextEditing(element, { ...REQUEST, multiline: true, maxLength: 8 }, onText);
    type('One<br>two');
    expect(onText).toHaveBeenLastCalledWith('One\ntwo', false);
    expect(press('Enter').defaultPrevented).toBe(false);
    type('One two three');
    expect(onText).toHaveBeenLastCalledWith('One two ', false);
    expect(element.textContent).toBe('One two ');
    press('Enter', { ctrlKey: true });
    expect(onText).toHaveBeenLastCalledWith('One two ', true);
  });

  it('takes only the text of what is pasted', () => {
    startTextEditing(element, REQUEST, onText);
    const paste = new Event('paste', { cancelable: true });
    Object.assign(paste, { clipboardData: { getData: () => '<b>New</b>' } });
    element.dispatchEvent(paste);
    expect(element.querySelector('b')).toBeNull();
    expect(onText).toHaveBeenLastCalledWith('<b>New</b>', false);
  });

  it('ends when something else is clicked, or the editor ends it', () => {
    startTextEditing(element, REQUEST, onText);
    element.dispatchEvent(new Event('blur'));
    expect(onText).toHaveBeenLastCalledWith('Welcome', true);
    startTextEditing(element, REQUEST, onText).finish();
    expect(onText).toHaveBeenCalledTimes(2);
  });

  it('reads text however the browser nests it', () => {
    element.innerHTML = 'a<div>b<br></div><!-- c -->';
    expect(textOf(element)).toBe('ab\n');
  });
});
