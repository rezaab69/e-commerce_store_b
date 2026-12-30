// Passkeys as the browser offers them (WebAuthn). The API made the options, and checks the answer;
// both travel as JSON, whose bytes are base64url. They are converted here, because browsers learned to
// do so later than to make passkeys. Where a browser has no passkeys, the admin does not speak of them.
import type { AdminApi } from '../api.ts';

type Attestation = Parameters<AdminApi['addPasskey']>[0]['body']['passkey'];
type Assertion = Parameters<AdminApi['signInWithPasskey']>[0]['body'];

export function offersPasskeys(): boolean {
  return typeof PublicKeyCredential === 'function' && 'credentials' in navigator;
}

/** The person closed the browser's window, or took too long: nothing to report as a failure. */
export function gaveUp(error: unknown): boolean {
  return error instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(error.name);
}

/** The device has a passkey of this account already. */
export function isKnownAlready(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'InvalidStateError';
}

function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function textOf(buffer: ArrayBuffer): string {
  const binary = Array.from(new Uint8Array(buffer), (byte) => String.fromCharCode(byte)).join('');
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

const named = (credentials: readonly PublicKeyCredentialDescriptorJSON[] = []) =>
  credentials.map(({ id, transports }) => ({
    id: bytesOf(id),
    type: 'public-key' as const,
    // Verified boundary: a browser passes over the ways it does not know.
    ...(transports === undefined ? {} : { transports: transports as AuthenticatorTransport[] }),
  }));

/** What the browser gave, and what a passkey says of itself both when made and when used. */
function answerOf(credential: Credential | null) {
  if (!(credential instanceof PublicKeyCredential)) {
    throw new DOMException('No passkey was chosen.', 'NotAllowedError');
  }
  return {
    given: credential.response,
    common: {
      id: credential.id,
      rawId: textOf(credential.rawId),
      type: 'public-key' as const,
      authenticatorAttachment: credential.authenticatorAttachment,
      clientExtensionResults: { ...credential.getClientExtensionResults() },
    },
  };
}

/** Asks for the options, then has the browser make a passkey. */
export async function createPasskey(api: AdminApi): Promise<Attestation> {
  const answer = await api.startPasskey();
  // Verified boundary: the API's options are WebAuthn's own, as JSON.
  const options = answer.options as unknown as PublicKeyCredentialCreationOptionsJSON;
  const { given, common } = answerOf(
    await navigator.credentials.create({
      publicKey: {
        ...(options as object as PublicKeyCredentialCreationOptions),
        challenge: bytesOf(options.challenge),
        user: { ...options.user, id: bytesOf(options.user.id) },
        excludeCredentials: named(options.excludeCredentials),
      },
    }),
  );
  // Verified boundary: `create` answers with an attestation.
  const response = given as AuthenticatorAttestationResponse;
  return {
    ...common,
    response: {
      clientDataJSON: textOf(response.clientDataJSON),
      attestationObject: textOf(response.attestationObject),
      transports: response.getTransports(),
    },
  };
}

/** Asks for a challenge, then has the person choose a passkey and open it. */
export async function provePasskey(api: AdminApi): Promise<Assertion> {
  const answer = await api.startPasskeySignIn();
  // Verified boundary: as above.
  const options = answer.options as unknown as PublicKeyCredentialRequestOptionsJSON;
  const { given, common } = answerOf(
    await navigator.credentials.get({
      publicKey: {
        ...(options as object as PublicKeyCredentialRequestOptions),
        challenge: bytesOf(options.challenge),
        allowCredentials: named(options.allowCredentials),
      },
    }),
  );
  // Verified boundary: `get` answers with an assertion.
  const response = given as AuthenticatorAssertionResponse;
  return {
    ...common,
    response: {
      clientDataJSON: textOf(response.clientDataJSON),
      authenticatorData: textOf(response.authenticatorData),
      signature: textOf(response.signature),
      userHandle: response.userHandle === null ? null : textOf(response.userHandle),
    },
  };
}
