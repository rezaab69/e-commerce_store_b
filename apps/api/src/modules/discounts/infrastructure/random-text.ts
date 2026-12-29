import { randomInt } from 'node:crypto';

/** Characters of `alphabet`, each as likely as any other, from the system's secure source. */
export function randomText(length: number, alphabet: string): string {
  return Array.from({ length }, () => alphabet.charAt(randomInt(alphabet.length))).join('');
}
