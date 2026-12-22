import { money } from '@sb/core';

import { describeProviderConformance } from '../test-support/provider-conformance.ts';
import { FakeBank, FakePaymentProvider } from './fake-provider.ts';

describeProviderConformance('the fake provider', () => {
  const provider = new FakePaymentProvider();
  const offline = new FakeBank();
  offline.online = false;
  const accountOf = (name: string) => ({
    mode: 'test' as const,
    credentials: { apiKey: `key-of-${name}`, webhookSecret: `secret-of-${name}` },
  });
  return {
    provider,
    account: accountOf('one'),
    stranger: accountOf('two'),
    amount: money(2_500, 'EUR'),
    otherAmount: money(2_400, 'EUR'),
    unknownRef: 'fake_nothing',
    offline: new FakePaymentProvider(offline),
    pay: (ref, outcome) => {
      provider.bank.pay(ref, outcome);
      return Promise.resolve();
    },
    notify: (ref, eventId) =>
      provider.bank.notification(accountOf('one').credentials, ref, eventId),
  };
});
