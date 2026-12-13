/**
 * A software WebAuthn authenticator for tests: it plays the phone's fingerprint/face unlock.
 * It builds real registration ("none" attestation, ES256) and sign-in responses, so the
 * server's verification runs for real.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';

const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest();
const u8 = (b: Buffer | Uint8Array) => new Uint8Array(b);

const UP = 0x01; // user present
const UV = 0x04; // user verified (biometric or device PIN)
const AT = 0x40; // attested credential data included

export class SoftAuthenticator {
  readonly credentialId = randomBytes(16);
  private readonly keys: { publicKey: KeyObject; privateKey: KeyObject } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  counter = 0;

  constructor(readonly rpId = 'localhost', readonly origin = 'http://localhost:3000') {}

  get id() {
    return b64url(this.credentialId);
  }

  private cosePublicKey(): Uint8Array {
    const jwk = this.keys.publicKey.export({ format: 'jwk' });
    return isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, u8(Buffer.from(jwk.x!, 'base64url'))],
        [-3, u8(Buffer.from(jwk.y!, 'base64url'))],
      ]),
    );
  }

  private authData(flags: number, rpId: string, withCredential: boolean): Buffer {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.counter);
    const parts = [sha256(rpId), Buffer.from([flags]), count];
    if (withCredential) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(this.credentialId.length);
      parts.push(Buffer.alloc(16), len, this.credentialId, Buffer.from(this.cosePublicKey()));
    }
    return Buffer.concat(parts);
  }

  private clientData(type: string, challenge: string, origin: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  /** What `startRegistration()` returns in the browser. */
  register(options: { challenge: string }, opts: { origin?: string; rpId?: string; userVerified?: boolean } = {}) {
    const authData = this.authData(UP | AT | (opts.userVerified === false ? 0 : UV), opts.rpId ?? this.rpId, true);
    const attestationObject = isoCBOR.encode(new Map<string, any>([['fmt', 'none'], ['attStmt', new Map()], ['authData', u8(authData)]]));
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key' as const,
      response: {
        clientDataJSON: b64url(this.clientData('webauthn.create', options.challenge, opts.origin ?? this.origin)),
        attestationObject: b64url(attestationObject),
        transports: ['internal'],
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
  }

  /** What `startAuthentication()` returns in the browser. */
  authenticate(options: { challenge: string }, opts: { origin?: string; userVerified?: boolean } = {}) {
    this.counter += 1;
    const authData = this.authData(UP | (opts.userVerified === false ? 0 : UV), this.rpId, false);
    const clientDataJSON = this.clientData('webauthn.get', options.challenge, opts.origin ?? this.origin);
    const signature = sign('sha256', Buffer.concat([authData, sha256(clientDataJSON)]), this.keys.privateKey);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key' as const,
      response: { clientDataJSON: b64url(clientDataJSON), authenticatorData: b64url(authData), signature: b64url(signature) },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
  }
}
