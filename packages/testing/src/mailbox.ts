// A mail server for the tests that read returned email over IMAP (P4-WP10). The suite that needs it
// starts it; nothing here persists, and any user signs in with the password.
import { GenericContainer, Wait } from 'testcontainers';

import { MAILBOX_IMAGE } from './images.ts';

// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password -- the password of a mailbox that lives as long as one test run
const PASSWORD = 'mailbox-test-only';
const IMAP_PORT = 31143;

export interface TestMailbox {
  /** `imap://` with a user and the password: the user's own empty mailbox. */
  url(user: string): string;
  stop(): Promise<void>;
}

export async function startMailbox(): Promise<TestMailbox> {
  const container = await new GenericContainer(MAILBOX_IMAGE)
    .withEnvironment({ USER_PASSWORD: `{PLAIN}${PASSWORD}` })
    .withCopyContentToContainer([
      {
        // Without TLS: the test reaches it on this computer alone.
        content: 'auth_allow_cleartext = yes\nssl = no\n',
        target: '/etc/dovecot/conf.d/test.conf',
        mode: 0o644,
      },
    ])
    .withExposedPorts(IMAP_PORT)
    .withWaitStrategy(Wait.forLogMessage(/starting up for imap/))
    .start();
  const address = `${container.getHost()}:${String(container.getMappedPort(IMAP_PORT))}`;
  return {
    url: (user) => `imap://${user}:${PASSWORD}@${address}`,
    stop: async () => {
      await container.stop();
    },
  };
}
