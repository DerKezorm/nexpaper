/**
 * Since 1.4.0: the browser's side of passkeys (WebAuthn), the same in every app (before, six apps had one copy of
 * ``lib/passkeys.ts``, nexdiary and nexpaper ``lib/webauthn.ts``, nexmail ``lib/passkey.ts``). The server's options
 * (JSON, binary fields as base64url, as ``passkeys.begin_register``/``begin_sign_in`` send them; also as one JSON
 * string) become what ``navigator.credentials`` takes, the browser's answer becomes JSON again as py_webauthn reads it.
 *
 * By hand instead of ``PublicKeyCredential.parseCreationOptionsFromJSON``: that exists only in newer browsers (Safari
 * 18, Chrome 129, Firefox 119); an older iPad would get a button that does nothing.
 *
 * Copied unchanged into frontend/src/vendor/nexkonten/ by bauplaene/konten/tools/sync.py; changed only there.
 */

type Json = Record<string, unknown>

/** What the browser's dialog ended in, apart from a passkey: the person closed it (``cancelled``), or this device
 * already holds a passkey of the account (``exists``). Thrown as ``PasskeyStop``; every other error goes on as it was. */
export type PasskeyStopReason = 'cancelled' | 'exists'

export class PasskeyStop extends Error {
  readonly reason: PasskeyStopReason

  constructor(reason: PasskeyStopReason) {
    super(`passkey_${reason}`)
    this.reason = reason
  }
}

export function toBytes(text: string): ArrayBuffer {
  const base = text.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base + '='.repeat((4 - (base.length % 4)) % 4))
  const bytes = new Uint8Array(raw.length)
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index)
  return bytes.buffer
}

export function toText(buffer: ArrayBuffer | null | undefined): string {
  if (!buffer) return ''
  let raw = ''
  for (const byte of new Uint8Array(buffer)) raw += String.fromCharCode(byte)
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Whether this browser can use passkeys at all: the API, and a secure context (https or localhost). */
export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext !== false && 'PublicKeyCredential' in window && !!navigator.credentials
}

/** A name for a new passkey from what the browser says about the device; the person may change it (nexdiary). */
export function guessPasskeyName(agent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  if (/iPhone/.test(agent)) return 'iPhone'
  if (/iPad/.test(agent)) return 'iPad'
  if (/Android/.test(agent)) return 'Android'
  if (/Windows/.test(agent)) return 'Windows Hello'
  if (/Macintosh|Mac OS X/.test(agent)) return 'Touch ID'
  if (/CrOS/.test(agent)) return 'Chromebook'
  if (/Linux/.test(agent)) return 'Linux'
  return 'Passkey'
}

function parsed(options: unknown): Json {
  const value = typeof options === 'string' ? (JSON.parse(options) as unknown) : options
  const json = value as Json
  // Some servers wrap the options as the browser's own JSON form: {"publicKey": {...}}.
  return (json.publicKey as Json | undefined) ?? json
}

function described(list: unknown): PublicKeyCredentialDescriptor[] | undefined {
  if (!Array.isArray(list)) return undefined
  return list.map((entry) => {
    const item = entry as Json
    return { ...item, id: toBytes(String(item.id)), type: 'public-key' } as PublicKeyCredentialDescriptor
  })
}

/** The options of ``passkeys.begin_register`` as ``navigator.credentials.create`` takes them. */
export function creationOptions(options: unknown): PublicKeyCredentialCreationOptions {
  const raw = parsed(options)
  const user = raw.user as Json
  return {
    ...raw,
    challenge: toBytes(String(raw.challenge)),
    user: { ...user, id: toBytes(String(user.id)) },
    excludeCredentials: described(raw.excludeCredentials) ?? [],
  } as unknown as PublicKeyCredentialCreationOptions
}

/** The options of ``passkeys.begin_sign_in`` as ``navigator.credentials.get`` takes them. */
export function requestOptions(options: unknown): PublicKeyCredentialRequestOptions {
  const raw = parsed(options)
  return {
    ...raw,
    challenge: toBytes(String(raw.challenge)),
    allowCredentials: described(raw.allowCredentials) ?? [],
  } as unknown as PublicKeyCredentialRequestOptions
}

/** The browser's answer as JSON, as the server (py_webauthn) reads it. */
export function credentialJson(credential: PublicKeyCredential): Json {
  const response = credential.response as AuthenticatorAttestationResponse & AuthenticatorAssertionResponse
  const body: Json = { clientDataJSON: toText(response.clientDataJSON) }
  if ('attestationObject' in response && response.attestationObject) {
    body.attestationObject = toText(response.attestationObject)
    body.transports = typeof response.getTransports === 'function' ? response.getTransports() : []
  }
  if ('authenticatorData' in response && response.authenticatorData) {
    body.authenticatorData = toText(response.authenticatorData)
    body.signature = toText(response.signature)
    body.userHandle = toText(response.userHandle)
  }
  return {
    id: credential.id,
    rawId: toText(credential.rawId),
    type: credential.type,
    response: body,
    clientExtensionResults: credential.getClientExtensionResults?.() ?? {},
    authenticatorAttachment: credential.authenticatorAttachment ?? null,
  }
}

/** ``NotAllowedError`` and ``AbortError``: the person closed the browser's dialog (or let it run out);
 * ``InvalidStateError`` on creating: the device already holds a passkey of this account (``excludeCredentials``). */
function stopOf(error: unknown, creating: boolean): PasskeyStop | null {
  const name = error instanceof Error || (typeof DOMException !== 'undefined' && error instanceof DOMException) ? (error as Error).name : ''
  if (name === 'NotAllowedError' || name === 'AbortError') return new PasskeyStop('cancelled')
  if (creating && name === 'InvalidStateError') return new PasskeyStop('exists')
  return null
}

/** The browser makes a new passkey from the server's options; its answer as JSON for ``passkeys.finish_register``. */
export async function createPasskey(options: unknown): Promise<Json> {
  let credential: Credential | null
  try {
    credential = await navigator.credentials.create({ publicKey: creationOptions(options) })
  } catch (error) {
    throw stopOf(error, true) ?? error
  }
  if (!credential) throw new PasskeyStop('cancelled')
  return credentialJson(credential as PublicKeyCredential)
}

/** The browser signs with a passkey; its answer as JSON for ``passkeys.finish_sign_in``. */
export async function getPasskey(options: unknown): Promise<Json> {
  let credential: Credential | null
  try {
    credential = await navigator.credentials.get({ publicKey: requestOptions(options) })
  } catch (error) {
    throw stopOf(error, false) ?? error
  }
  if (!credential) throw new PasskeyStop('cancelled')
  return credentialJson(credential as PublicKeyCredential)
}
