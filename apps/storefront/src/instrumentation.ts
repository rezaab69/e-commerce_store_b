/**
 * Runs once when the server starts. Loading the configuration here makes an invalid setting stop
 * the server at start, not at its first request (engineering standards §4.2).
 */
export async function register(): Promise<void> {
  await import('./env.ts');
}
