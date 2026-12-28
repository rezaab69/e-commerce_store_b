import { describe, expect, it } from 'vitest';

import { isApiTokenPermission } from './permissions.ts';
import { acceptsApiToken, storeScopeOf } from './route.ts';
import { WEBHOOK_EVENTS } from './webhook-events.ts';
import {
  CreateWebhookRequest,
  UpdateWebhookRequest,
  WEBHOOK_ROUTES,
  WEBHOOK_TEST_TOPIC,
  WEBHOOK_TOPIC_NAMES,
  WEBHOOK_TOPICS,
} from './webhooks.ts';

const REQUEST = {
  name: 'ERP',
  url: 'https://erp.example.com/hooks?store=1',
  topics: ['order.placed'],
};

describe('the topic catalog (API-005)', () => {
  it('holds events of the platform, each once, with what reading them needs', () => {
    expect(new Set(WEBHOOK_TOPIC_NAMES).size).toBe(WEBHOOK_TOPICS.length);
    // One definition for each, so a second version of an event has to be thought about here.
    expect(WEBHOOK_EVENTS.map(({ type }) => type)).toEqual(WEBHOOK_TOPIC_NAMES);
    for (const { topic, permission } of WEBHOOK_TOPICS) {
      expect(isApiTokenPermission(permission), topic).toBe(true);
    }
    expect(WEBHOOK_TOPIC_NAMES).not.toContain(WEBHOOK_TEST_TOPIC);
  });

  it('tells nobody outside of what is between the parts of the platform', () => {
    for (const type of ['webhook.disabled', 'subscription.changed']) {
      expect(WEBHOOK_TOPIC_NAMES).not.toContain(type);
    }
  });
});

describe('the routes of webhooks', () => {
  it('are for people of a store alone', () => {
    for (const route of WEBHOOK_ROUTES) {
      expect(storeScopeOf(route), route.operationId).toBe('store-path');
      expect(acceptsApiToken(route), route.operationId).toBe(false);
    }
  });

  it('ask who is there before the data of a store goes somewhere new', () => {
    const asking = WEBHOOK_ROUTES.filter((route) => 'stepUp' in route).map((r) => r.operationId);
    expect(asking).toEqual(['createWebhook', 'updateWebhook', 'rotateWebhookSecret']);
  });
});

describe('CreateWebhookRequest', () => {
  it('takes a public address and topics of the catalog', () => {
    expect(CreateWebhookRequest.parse(REQUEST)).toEqual(REQUEST);
    expect(UpdateWebhookRequest.parse({ enabled: false })).toEqual({ enabled: false });
  });

  it.each([
    [{ url: 'http://erp.example.com' }],
    [{ url: 'https://127.0.0.1/hooks' }],
    [{ url: 'https://[::1]/hooks' }],
    [{ url: 'ftp://erp.example.com' }],
    [{ url: `https://erp.example.com/${'x'.repeat(2_000)}` }],
    [{ topics: [] }],
    [{ topics: ['order.imagined'] }],
    [{ topics: [WEBHOOK_TEST_TOPIC] }],
    [{ name: ' ' }],
    [{ secret: 'mine' }],
  ])('refuses %j', (change) => {
    expect(CreateWebhookRequest.safeParse({ ...REQUEST, ...change }).success).toBe(false);
  });
});
