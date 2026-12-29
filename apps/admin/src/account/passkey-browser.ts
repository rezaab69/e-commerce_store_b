// Passkeys as the browser offers them (WebAuthn level 3), with its own conversion from and to JSON;
// where a browser has none, the admin does not speak of passkeys. The API made the options, and checks
// the answer.
import type { AdminApi } from '../api.ts';

type Attestation = Parameters<AdminApi['addPasskey']>[0]['body']['passkey'];
type Assertion = Parameters<AdminApi['signInWithPasskey']>[0]['body'];

export function offersPasskeys(): boolean {
  return (
    typeof PublicKeyCredential === 'function' &&
    typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function'
  );
}

/** The person closed the browser's window, or took too long: nothing to report as a failure. */
export function gaveUp(error: unknown): boolean {
  return error instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(error.name);
}

/** The device has a passkey of this account already. */
export function isKnownAlready(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'InvalidStateError';
}

function answerOf(credential: Credential | null): unknown {
  if (!(credential instanceof PublicKeyCredential)) {
    throw new DOMException('No passkey was chosen.', 'NotAllowedError');
  }
  return credential.toJSON();
}

/** Asks for the options, then has the browser make a passkey. */
export async function createPasskey(api: AdminApi): Promise<Attestation> {
  const { options } = await api.startPasskey();
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(
    // Verified boundary: the API's options are the browser's own format.
    options as unknown as PublicKeyCredentialCreationOptionsJSON,
  );
  return answerOf(await navigator.credentials.create({ publicKey })) as Attestation;
}

/** Asks for a challenge, then has the person choose a passkey and open it. */
export async function provePasskey(api: AdminApi): Promise<Assertion> {
  const { options } = await api.startPasskeySignIn();
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(
    // Verified boundary: as above.
    options,
  );
  return answerOf(await navigator.credentials.get({ publicKey })) as Assertion;
}
