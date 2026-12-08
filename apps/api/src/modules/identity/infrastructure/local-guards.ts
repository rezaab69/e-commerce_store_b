// Adapters of the BreachedPasswordChecker and BotChallenge ports (system architecture §13) that
// call no outside service: for now the platform depends on no hosted provider (decision of
// 2026-11-22, P0-WP8). The k-anonymity range API and a challenge widget join as further adapters.
import type { BotChallenge, BreachedPasswordChecker } from '../application/ports.ts';

/**
 * Passwords of at least 10 characters that top the published lists of breached passwords. Shorter
 * ones are refused by the length rule anyway. A stand-in for the full breach corpus.
 */
const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  '0000000000',
  '0123456789',
  '1111111111',
  '1234567890',
  '12345678910',
  '123456789a',
  '1234qwerasdf',
  '123qweasdzxc',
  '1q2w3e4r5t',
  '1q2w3e4r5t6y',
  '1qaz2wsx3edc',
  '9876543210',
  'a123456789',
  'aaaaaaaaaa',
  'abc1234567',
  'abcd123456',
  'abcdefghij',
  'administrator',
  'asdfghjkl1',
  'baseball123',
  'changeme123',
  'computer123',
  'dragon12345',
  'football123',
  'iloveyou123',
  'letmein123',
  'master12345',
  'monkey12345',
  'mypassword',
  'mypassword1',
  'p@ssw0rd123',
  'passw0rd123',
  'password01',
  'password12',
  'password123',
  'password1234',
  'password12345',
  'passwordpassword',
  'princess123',
  'q1w2e3r4t5',
  'qazwsxedcrfv',
  'qwerty12345',
  'qwerty123456',
  'qwertyuiop',
  'qwertyuiop123',
  'shadow12345',
  'starwars123',
  'sunshine123',
  'superman123',
  'trustno1234',
  'welcome123',
  'whatever123',
  'zaq12wsxcde3',
  'zxcvbnm123',
]);

export class OfflineBreachedPasswordChecker implements BreachedPasswordChecker {
  isBreached(password: string): Promise<boolean> {
    return Promise.resolve(COMMON_PASSWORDS.has(password.toLowerCase()));
  }
}

/** Accepts every response; security §5.1's challenge comes with an edge or widget adapter. */
export class NoopBotChallenge implements BotChallenge {
  verify(): Promise<boolean> {
    return Promise.resolve(true);
  }
}
