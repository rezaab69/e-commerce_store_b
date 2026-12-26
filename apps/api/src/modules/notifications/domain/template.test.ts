import { describe, expect, it } from 'vitest';

import { NOTIFICATIONS, type NotificationType } from './notification.ts';
import { fillTemplate, oneLine, TEMPLATE_VARIABLES, templateIssues } from './template.ts';

const TEXT = {
  subject: '{{store_name}}: order {{ order_name }}',
  title: 'Hello {{customer_name}}',
  body: 'We packed {{order_name}}.\nToday.\n\nYou paid {{order_total}}.',
};

describe('the words of an email (NTF-002, P6.6.1)', () => {
  it('are filled with values, paragraph by paragraph', () => {
    const values = {
      store_name: 'Lamps',
      order_name: '#1001',
      customer_name: 'Ada',
      order_total: '€10',
    };
    expect(templateIssues('order_confirmation', TEXT)).toEqual([]);
    expect(fillTemplate(TEXT, values)).toEqual({
      subject: 'Lamps: order #1001',
      title: 'Hello Ada',
      paragraphs: ['We packed #1001.\nToday.', 'You paid €10.'],
    });
  });

  it('leave out a paragraph whose variable has nothing to say', () => {
    const body = 'Come back.\n\nUse {{discount_code}} for less.';
    const text = { subject: 'x', title: 'x', body };
    expect(fillTemplate(text, { discount_code: '' }).paragraphs).toEqual(['Come back.']);
    expect(fillTemplate(text, { discount_code: 'TEN' }).paragraphs).toHaveLength(2);
  });

  it('say which variable is unknown, or not written as one', () => {
    const issues = templateIssues('order_confirmation', {
      subject: '{{code}}',
      title: '{{ order.name }}',
      body: 'Fine {{order_name}} but {{ order_name',
    });
    expect(issues).toEqual([
      { field: 'subject', code: 'unknown_variable', found: 'code' },
      { field: 'title', code: 'malformed_variable', found: '{{ order.name }}' },
      { field: 'body', code: 'malformed_variable', found: '{{ order_name' },
    ]);
  });

  it('exist for every email', () => {
    expect(Object.keys(TEMPLATE_VARIABLES)).toEqual(Object.keys(NOTIFICATIONS));
  });
});

describe('what an attacker writes into a value or a template (P6-WP6 Verify)', () => {
  it.each([
    '{{constructor}}',
    '{{__proto__}}',
    '{{#each orders}}x{{/each}}',
    '{{{store_name}}}',
    '{{ store_name.constructor("return process")() }}',
    '{{=<% %>=}}',
    '${process.env.SECRET}{{x}}',
    '<%= 7*7 %>{{7*7}}',
  ])('%s is refused, never run', (attempt) => {
    const text = { subject: 'Hi', title: 'Hi', body: attempt };
    expect(templateIssues('order_confirmation', text)).not.toEqual([]);
    // Even if it had been stored: nothing of it is evaluated.
    const [said = ''] = fillTemplate(text, { store_name: 'Lamps' }).paragraphs;
    expect(said).not.toMatch(/49|SECRET=|\[object|function/);
  });

  it('is not read again once it stands in the text', () => {
    const text = { subject: '{{customer_name}}', title: 'x', body: '{{customer_name}}' };
    const values = { customer_name: '{{order_total}} ${1+1} {{code}}', order_total: '€10' };
    const { subject, paragraphs } = fillTemplate(text, values);
    expect(subject).toBe('{{order_total}} ${1+1} {{code}}');
    expect(paragraphs).toEqual(['{{order_total}} ${1+1} {{code}}']);
  });

  it('adds no header: a subject is one line', () => {
    const attack = 'Ada\r\nBcc: all@example.com\u2028X-Evil: 1\u0000';
    const text = { subject: 'From {{customer_name}}', title: 'x', body: '' };
    const { subject } = fillTemplate(text, { customer_name: attack });
    expect(subject).toBe('From Ada Bcc: all@example.com X-Evil: 1');
    expect(oneLine('a\tb\n\nc')).toBe('a b c');
  });

  it('cannot reach what every object has', () => {
    const text = { subject: '{{constructor}}', title: '{{to_string}}', body: '' };
    expect(fillTemplate(text, {})).toMatchObject({ subject: '', title: '' });
  });
});

describe('every type', () => {
  it.each(Object.keys(NOTIFICATIONS) as NotificationType[])('%s may name the store', (type) => {
    expect(TEMPLATE_VARIABLES[type]).toContain('store_name');
  });
});
