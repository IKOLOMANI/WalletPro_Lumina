import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration, WebAuthnError } from '@simplewebauthn/browser';
import { del, get, post } from './api';

// Biometrics on the web are passkeys: the phone's Face ID / fingerprint unlocks a key that never
// leaves the device. WalletPro only ever sees a signature. Contract: docs/api/identity-and-governance.md.

const FLAG = 'walletpro.passkey'; // this device has a passkey for some account (so sign-in may offer it)

/** True when this device can create a passkey unlocked by biometrics or the device lock. */
export async function biometricsAvailable(): Promise<boolean> {
  if (!browserSupportsWebAuthn()) return false;
  try {
    return await platformAuthenticatorIsAvailable();
  } catch {
    return false;
  }
}

/** "Face ID" on iPhone/iPad, "fingerprint" on Android, "biometrics" elsewhere. */
export function biometricsName(): 'Face ID' | 'fingerprint' | 'biometrics' {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return 'Face ID';
  if (/Android/.test(ua)) return 'fingerprint';
  return 'biometrics';
}

export function deviceHasPasskey(): boolean {
  try {
    return localStorage.getItem(FLAG) === '1';
  } catch {
    return false;
  }
}

function remember(on: boolean) {
  try {
    if (on) localStorage.setItem(FLAG, '1');
    else localStorage.removeItem(FLAG);
  } catch {
    /* private mode: sign-in just won't auto-prompt */
  }
}

/** The person cancelled or dismissed the device prompt (not an error worth shouting about). */
export function wasCancelled(e: unknown) {
  return (e instanceof WebAuthnError && e.code === 'ERROR_CEREMONY_ABORTED') || (e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError'));
}

function deviceLabel() {
  const ua = navigator.userAgent;
  const kind = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android phone' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : 'This device';
  return kind;
}

/** Register a passkey on this device for the signed-in member. Throws on failure or cancel. */
export async function registerPasskey() {
  const { challengeId, options } = await post<{ challengeId: string; options: any }>('/api/auth/passkeys/register/options');
  const response = await startRegistration({ optionsJSON: options });
  const r = await post<{ passkey: { id: string } }>('/api/auth/passkeys/register/verify', { challengeId, response, name: deviceLabel() });
  remember(true);
  return r.passkey;
}

/** Sign in with a passkey. Without an identifier the browser offers any passkey saved for this site. */
export async function signInWithPasskey(identifier?: string) {
  const { challengeId, options } = await post<{ challengeId: string; options: any }>('/api/auth/passkeys/login/options', identifier ? { identifier } : {});
  const response = await startAuthentication({ optionsJSON: options });
  const r = await post<{ step: string }>('/api/auth/passkeys/login/verify', { challengeId, response });
  remember(true);
  return r;
}

export type Passkey = { id: string; name: string; created_at: string; last_used_at: string | null };
export const listPasskeys = () => get<{ items: Passkey[] }>('/api/me/passkeys');
export async function removePasskey(id: string, last: boolean) {
  await del(`/api/me/passkeys/${id}`);
  if (last) remember(false);
}
