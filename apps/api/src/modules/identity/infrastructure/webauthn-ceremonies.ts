// The WebAuthn ceremonies with @simplewebauthn/server (ADR-007: small audited primitives). The relying
// party is the admin's host. Every ceremony asks the device to verify its user, with a finger, a face
// or a PIN: that is what makes a passkey two factors. No attestation: which device it is, we do not
// ask.
import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

import type {
  PasskeyAnswer,
  PasskeyCeremonies,
  PasskeyOptions,
  StoredPasskey,
} from '../application/ports.ts';

const asOptions = (options: { readonly challenge: string }): PasskeyOptions => ({
  challenge: options.challenge,
  options: { ...options },
});

/** The library throws for whatever is wrong with an answer: that is a no, never a fault. */
async function orNull<T>(verify: () => Promise<T | null>): Promise<T | null> {
  try {
    return await verify();
  } catch {
    return null;
  }
}

export class WebAuthnCeremonies implements PasskeyCeremonies {
  readonly #origin: string;
  readonly #host: string;
  readonly #name: string;

  constructor(adminUrl: string, productName: string) {
    const { hostname, origin } = new URL(adminUrl);
    this.#origin = origin;
    this.#host = hostname;
    this.#name = productName;
  }

  async creation(
    user: Parameters<PasskeyCeremonies['creation']>[0],
    existing: readonly StoredPasskey[],
  ): Promise<PasskeyOptions> {
    return asOptions(
      await generateRegistrationOptions({
        rpName: this.#name,
        rpID: this.#host,
        userName: user.email,
        userDisplayName: user.name,
        userID: new TextEncoder().encode(user.id),
        attestationType: 'none',
        excludeCredentials: existing.map(({ credentialId, transports }) => ({
          id: credentialId,
          transports: [...transports],
        })),
        // Kept by the device with the account it is of, so that signing in needs no email address.
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      }),
    );
  }

  async proof(): Promise<PasskeyOptions> {
    return asOptions(
      await generateAuthenticationOptions({ rpID: this.#host, userVerification: 'required' }),
    );
  }

  challengeOf({ response }: PasskeyAnswer): string | null {
    try {
      const text = Buffer.from(response.clientDataJSON, 'base64url').toString('utf8');
      const { challenge } = JSON.parse(text) as { readonly challenge?: unknown };
      return typeof challenge === 'string' && challenge !== '' ? challenge : null;
    } catch {
      return null;
    }
  }

  created(answer: PasskeyAnswer, challenge: string): ReturnType<PasskeyCeremonies['created']> {
    // Verified boundary: the contract checked the shape, and the library checks the rest.
    const response = answer as unknown as RegistrationResponseJSON;
    return orNull(async () => {
      const { registrationInfo, verified } = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: this.#origin,
        expectedRPID: this.#host,
        requireUserVerification: true,
      });
      if (!verified) return null;
      const { credential, credentialBackedUp } = registrationInfo;
      return {
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey),
        counter: credential.counter,
        transports: response.response.transports ?? [],
        isSynced: credentialBackedUp,
      };
    });
  }

  proven(
    answer: PasskeyAnswer,
    challenge: string,
    passkey: StoredPasskey,
  ): ReturnType<PasskeyCeremonies['proven']> {
    // Verified boundary: as above.
    const response = answer as unknown as AuthenticationResponseJSON;
    return orNull(async () => {
      const { authenticationInfo, verified } = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: this.#origin,
        expectedRPID: this.#host,
        credential: {
          id: passkey.credentialId,
          publicKey: new Uint8Array(passkey.publicKey),
          counter: passkey.counter,
          transports: [...passkey.transports],
        },
        requireUserVerification: true,
      });
      return verified
        ? {
            counter: authenticationInfo.newCounter,
            isSynced: authenticationInfo.credentialBackedUp,
          }
        : null;
    });
  }
}
