import { describe, expect, it } from 'vitest';

import {
  bridgeMessage,
  type EditorMessage,
  type PreviewMessage,
  readEditorMessage,
  readPreviewMessage,
} from './editor-bridge.ts';

const TARGET = { template: 'index', sectionId: 'hero', blockId: null };

describe('the editor bridge (P5.1.4)', () => {
  it.each<PreviewMessage>([
    { type: 'ready', path: '/', template: 'index' },
    { type: 'navigated', path: '/products/desk?size=2', template: 'product' },
    { type: 'selected', target: TARGET },
    { type: 'section-error', targets: [TARGET] },
    { type: 'section-error', targets: [] },
  ])('carries $type from the preview to the editor only', (message) => {
    expect(readPreviewMessage(bridgeMessage(message))).toMatchObject(message);
    expect(readEditorMessage(bridgeMessage(message))).toBeNull();
  });

  it.each<EditorMessage>([
    { type: 'select', target: { ...TARGET, blockId: 'slide-1' } },
    { type: 'select', target: null },
    { type: 'navigate', path: '/collections' },
    { type: 'refresh' },
    { type: 'patch', target: TARGET, setting: 'heading', format: 'text', value: 'Hi' },
    { type: 'patch', target: TARGET, setting: 'body', format: 'html', value: '' },
    { type: 'set-theme-vars', settings: { colorAccent: '#ff0000', radius: 6, logo: null } },
  ])('carries $type from the editor to the preview only', (message) => {
    expect(readEditorMessage(bridgeMessage(message))).toMatchObject(message);
    expect(readPreviewMessage(bridgeMessage(message))).toBeNull();
  });

  it.each<[string, unknown]>([
    ['another program’s message', { type: 'refresh' }],
    ['another version', { ...bridgeMessage({ type: 'refresh' }), version: 2 }],
    ['an unknown member', { ...bridgeMessage({ type: 'refresh' }), more: 1 }],
    ['another site', bridgeMessage({ type: 'navigate', path: 'https://example.com/' })],
    ['another host by its path', bridgeMessage({ type: 'navigate', path: '//example.com/' })],
    ['a script', bridgeMessage({ type: 'navigate', path: 'javascript:alert(1)' })],
    [
      'a value that is no setting of a style',
      { ...bridgeMessage({ type: 'refresh' }), type: 'set-theme-vars', settings: { a: {} } },
    ],
    ['text', 'refresh'],
    ['nothing', null],
  ])('drops %s', (_, data) => {
    expect(readEditorMessage(data)).toBeNull();
  });
});
