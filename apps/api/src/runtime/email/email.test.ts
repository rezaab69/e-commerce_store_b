// The SMTP adapter against a mail server of a few lines, which says what a test needs.
import { createServer, type Server } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { createSmtpEmailProvider, EmailRefusedError } from './email.ts';

const EMAIL = { to: 'ada@example.com', subject: 'Hello', text: 'Hi', html: '<p>Hi</p>' };

let server: Server | undefined;

/** Speaks as much SMTP as the adapter needs; `answers` replaces the answer to a command. */
async function mailServer(answers: Readonly<Record<string, string>> = {}) {
  const commands: string[] = [];
  let data = '';
  const listening = createServer((socket) => {
    let inData = false;
    socket.setEncoding('utf8');
    socket.on('error', () => undefined);
    socket.write('220 ready\r\n');
    let rest = '';
    socket.on('data', (chunk: string) => {
      const lines = `${rest}${chunk}`.split('\r\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (inData) {
          if (line === '.') {
            inData = false;
            socket.write('250 taken\r\n');
          } else data += `${line}\n`;
          continue;
        }
        commands.push(line);
        const verb = line.split(' ')[0]?.toUpperCase() ?? '';
        const answer = answers[verb] ?? (verb === 'DATA' ? '354 go on' : '250 ok');
        inData = answer.startsWith('354');
        socket.write(`${answer}\r\n`);
      }
    });
  });
  server = listening;
  await new Promise<void>((resolve) => {
    listening.listen(0, '127.0.0.1', resolve);
  });
  const address = listening.address();
  if (address === null || typeof address === 'string') throw new Error('No port');
  return { url: `smtp://127.0.0.1:${String(address.port)}`, commands, message: () => data };
}

afterEach(() => {
  server?.close();
});

describe('email over SMTP (P4.10.4)', () => {
  it('tells mail programs how to unsubscribe from marketing, and only from that (MKT-003)', async () => {
    const { url, message } = await mailServer();
    const provider = createSmtpEmailProvider({ url, from: 'no-reply@example.com' });
    await provider.send(EMAIL);
    expect(message()).not.toContain('List-Unsubscribe');

    const unsubscribeUrl = 'https://lamps.example.com/email-preferences/abc';
    await provider.send({ ...EMAIL, unsubscribeUrl });
    provider.close();
    expect(message()).toContain(`List-Unsubscribe: <${unsubscribeUrl}>`);
    expect(message()).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click');
  });

  it('goes out under the store’s name, from the platform’s address', async () => {
    const { url, commands, message } = await mailServer();
    const provider = createSmtpEmailProvider({
      url,
      from: 'StoreBuilder <no-reply@example.com>',
      bounceAddress: 'bounces@example.com',
    });

    const messageId = await provider.send({
      ...EMAIL,
      fromName: 'Lamps, "Ltd" <x@evil.example>',
      replyTo: 'hello@lamps.example',
      reference: 'abc.def',
    });
    provider.close();

    expect(messageId).toBe('<abc.def@example.com>');
    expect(commands).toEqual(
      expect.arrayContaining([
        expect.stringContaining('MAIL FROM:<bounces@example.com>'),
        expect.stringContaining('RCPT TO:<ada@example.com>'),
      ]),
    );
    expect(message()).toContain('Message-ID: <abc.def@example.com>');
    expect(message()).toMatch(/^From: .*<no-reply@example\.com>$/m);
    expect(message()).toContain('Reply-To: hello@lamps.example');
    expect(message()).toContain('Auto-Submitted: auto-generated');
  });

  it('keeps the platform’s own sender when no store is named', async () => {
    const { url, commands, message } = await mailServer();
    const provider = createSmtpEmailProvider({ url, from: 'StoreBuilder <no-reply@example.com>' });

    await provider.send(EMAIL);
    provider.close();

    expect(commands).toContainEqual(expect.stringContaining('MAIL FROM:<no-reply@example.com>'));
    expect(message()).toContain('From: StoreBuilder <no-reply@example.com>');
  });

  it('tells an address that is refused for good from what may work later', async () => {
    const send = async (answers: Record<string, string>) => {
      const { url } = await mailServer(answers);
      const provider = createSmtpEmailProvider({ url, from: 'no-reply@example.com' });
      const error: unknown = await provider.send(EMAIL).catch((thrown: unknown) => thrown);
      provider.close();
      server?.close();
      return error;
    };

    const refused = await send({ RCPT: '550 5.1.1 no such user' });
    expect(refused).toBeInstanceOf(EmailRefusedError);
    expect((refused as Error).message).toContain('550 5.1.1 no such user');
    for (const answers of [
      { RCPT: '450 4.2.1 try later' },
      // The relay's own trouble with the platform: every email would fail.
      { MAIL: '550 sender not allowed' },
    ]) {
      const later = await send(answers);
      expect(later).toBeInstanceOf(Error);
      expect(later).not.toBeInstanceOf(EmailRefusedError);
    }
  });
});
