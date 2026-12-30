// `sb-theme submit`: sends the theme's files to the platform through the partner's development
// store, with an API token of it that may change themes.
import { Problem, submitTheme, ThemeSubmission } from '@sb/contracts';

export interface Submission {
  readonly apiUrl: string;
  readonly storeId: string;
  readonly token: string;
  /** The files, as `sb-theme package` writes them. */
  readonly submission: string;
}

/** What the platform says of a theme it does not take; something on the way may answer otherwise. */
const Refusal = Problem.pick({ detail: true, errors: true });

export async function sendTheme(
  { apiUrl, storeId, token, submission }: Submission,
  fetchImpl: typeof fetch,
): Promise<{ readonly ok: boolean; readonly lines: readonly string[] }> {
  const path = submitTheme.path.replace('{storeId}', encodeURIComponent(storeId));
  const response = await fetchImpl(new URL(path, apiUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: submission,
  });
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const { name, version } = ThemeSubmission.parse(body);
    return {
      ok: true,
      lines: [`Sent ${name} ${version}. Your partner page shows what the review says.`],
    };
  }
  const refusal = Refusal.safeParse(body);
  const { detail, errors } = refusal.success ? refusal.data : { detail: '', errors: [] };
  return {
    ok: false,
    lines: [
      `The platform answered ${String(response.status)}. ${detail}`.trim(),
      ...errors.map(({ path, message }) => `${path}  ${message}`),
    ],
  };
}
