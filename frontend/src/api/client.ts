/**
 * The server's API, `/api/v1`. Every call names this browser tab in `X-Nexpaper-Client` (changes without it are refused, the
 * wall against requests from other sites). Errors come back as `ApiError` with the server's code; the page builds
 * its sentence from `errors.<code>` in the language files.
 */

import i18n from 'i18next'

import type { Enrolment, SecurityCalls } from '../vendor/nexkonten/SecurityBoxes'
import type { AuthentikAddress, MyOidcProvider } from '../vendor/nexoidc/oidc'

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly values: Record<string, unknown> = {},
  ) {
    super(code)
  }
}

const CLIENT_KEY = 'nexpaper.client'
/** Sent on `window` when a request finds that the session is gone: the page goes back to the sign-in. */
export const SIGNED_OUT_EVENT = 'nexpaper:signed-out'

function randomId(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return 'tab-' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

let clientId: string | null = null

/** One id per tab: sessionStorage survives a reload of the tab but is not shared with other tabs. */
export function tabId(): string {
  if (clientId) return clientId
  try {
    clientId = sessionStorage.getItem(CLIENT_KEY)
    if (!clientId) {
      clientId = randomId()
      sessionStorage.setItem(CLIENT_KEY, clientId)
    }
  } catch {
    clientId = randomId()
  }
  return clientId
}

type Options = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  query?: Record<string, string | number | boolean | string[] | undefined>
  body?: unknown
  /** A file as the body (an upload), sent as it is. */
  raw?: Blob
  /** Files in a form (the browser's upload); the browser makes the boundary. */
  form?: FormData
  /** Stops the request (a cancelled upload). */
  signal?: AbortSignal
  /** The answer is a file, not JSON. */
  blob?: boolean
  /** Headers of its own, next to the ones every request carries (the password of an upload). */
  headers?: Record<string, string>
  /** Sent even while the page closes (the last draft). */
  keepalive?: boolean
}

const BUSY_TRIES = 3
const BUSY_WAIT_MS = 1500

export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const repeatable = (options.method ?? 'GET') === 'GET'
  for (let attempt = 1; ; attempt++) {
    try {
      return await once<T>(path, options)
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'busy' && repeatable && attempt < BUSY_TRIES)) throw error
      await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS))
    }
  }
}

async function once<T>(path: string, options: Options): Promise<T> {
  const url = new URL(path, window.location.origin)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (Array.isArray(value)) for (const item of value) url.searchParams.append(key, item)
    else if (value !== undefined) url.searchParams.set(key, String(value))
  }
  // The language the page is shown in: what an account without a language of its own starts with (its values).
  const headers: Record<string, string> = { ...options.headers, Accept: 'application/json', 'X-Nexpaper-Client': tabId(), ...(i18n.language ? { 'X-Nexpaper-Language': i18n.language } : {}) }
  let body: BodyInit | undefined
  if (options.raw) body = options.raw
  else if (options.form) body = options.form
  else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  }
  let response: Response
  try {
    response = await fetch(url.pathname + url.search, { method: options.method ?? 'GET', headers, body, ...(options.keepalive ? { keepalive: true } : {}), ...(options.signal ? { signal: options.signal } : {}) })
  } catch (error) {
    // A request the page stopped on purpose is no network trouble.
    if (options.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw new ApiError(0, 'cancelled')
    throw new ApiError(0, 'network')
  }
  if (response.status === 204) return undefined as T
  if (options.blob && response.ok) return (await response.blob()) as T
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = data?.detail
    if (detail && typeof detail === 'object' && typeof detail.code === 'string') {
      const { code, message: _message, ...values } = detail
      if (code === 'sign_in_required') window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
      // How long the server asks to wait (a brake, a busy moment), in seconds, for the page to try again then.
      const wait = Number(response.headers?.get?.('Retry-After') ?? NaN)
      if (Number.isFinite(wait) && wait >= 0 && values.retry_after === undefined) values.retry_after = wait
      throw new ApiError(response.status, code, values)
    }
    throw new ApiError(response.status, response.status === 401 ? 'sign_in_required' : 'internal_error')
  }
  return data as T
}

/** A request whose answer the caller reads itself (the shared module sprachen), with what every call of nexpaper
 * carries: this tab in `X-Nexpaper-Client` and the language of the page. */
export function tabFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = { ...(init.headers as Record<string, string> | undefined), 'X-Nexpaper-Client': tabId(), ...(i18n.language ? { 'X-Nexpaper-Language': i18n.language } : {}) }
  return fetch(path, { credentials: 'same-origin', ...init, headers })
}

// ---- Types ----------------------------------------------------------------------------------------------------------

export type ThemeChoice = 'system' | 'light' | 'dark'
export type ArchiveView = 'list' | 'grid'

export type Profile = {
  mode: ThemeChoice
  /** A phone opens on the quick upload instead of the archive (it works with the phone block). */
  quick_start: boolean
  /** How the archive shows the documents. */
  view: ArchiveView
  /** The vault new documents go to; none: the personal one. */
  default_vault: number | null
  /** The time zone; what a notice of a new sign-in names its time in. */
  timezone: string
  /** Reported by a browser, or chosen by the person (then no browser changes it). */
  timezone_source: 'browser' | 'manual'
  /** The AI for this person (Account, AI); off: no proposals, and the server refuses. */
  ai: boolean
  /** A push and a mail when the account signs in from a new device. */
  notify_login: boolean
  /** Deadlines for this person (My account › Notifications); off: no menu item, no reminders, no weekly mail. */
  deadlines: boolean
}

export type Me = {
  id: number
  name: string
  display_name: string
  role: 'operator' | 'member'
  sign_in: 'password' | 'oidc'
  email: string
  /** Confirmed by a link sent to it; an address the operator typed or a sign-in provider sent is not. */
  email_confirmed: boolean
  /** A new address waiting for its link; `email` stays until it is opened. */
  email_pending: string
  language: string
  /** Linked to at least one sign-in provider (which ones: `oidcApi.mine`). */
  oidc_linked: boolean
  /** A second factor of any kind: a code from an app or a passkey. */
  two_factor: boolean
  /** A code from an app. */
  totp: boolean
  /** How many passkeys. */
  passkeys: number
  two_factor_recovery_left: number
  avatar: string | null
  version: string
  whats_new_seen: string
  profile: Profile
  mail?: boolean
  /** Whether this session may only set up the second factor, or (until set up) reaches only its own account page. */
  second_factor_setup_required?: boolean
  /** `setup`: right after the password, only the setup; `codes`: the recovery codes to confirm; `full`. */
  session_stage?: SessionStage
  /** The operator asks this account for a second factor: the last one cannot be turned off. */
  second_factor_required?: boolean
  /** What the operator allows this account (on from the start): the AI. */
  ai_allowed?: boolean
  /**
   * This session came in through a provider that checks the second factor, and the account (with a password) has none
   * of its own: its device tokens and API keys wait until it sets one up. Making one stays possible.
   */
  keys_wait_for_second_factor?: boolean
  // --- Since the shared account module (konten 0.3.9) ---
  /** The account has a password of its own (else it signs in through providers only). */
  has_password?: boolean
  /** The address counts: signing in with it, "Forgot your password?". `email_confirmed` says it is proven by a link
   * (only then does the intake trust it). */
  email_counts?: boolean
  email_source?: '' | 'provider'
  /** The username before the last change ("formerly …" under the field). */
  former_name?: string
  /** The address a sign-in provider knows the account by, offered in the profile, with the provider's name. */
  offered_email?: string
  offered_email_provider?: string
  /** `none`, `active`, `required` or `passkey` (the module's `SECOND_FACTOR_STATE`). */
  factor_state?: string
  /** NEXPAPER_SECOND_FACTOR_OFF holds. */
  second_factor_off?: boolean
  password_changed_at?: string | null
  /** A password set through a link (`self`, `operator`, `server`): the ways in that stayed are listed until put away. */
  new_password_origin?: string
  /** A link for a new address can be mailed (a mail server and the public address). */
  mail_links?: boolean
  passkeys_allowed?: boolean
  /** Since E49: the box Passkeys offers "Add a passkey" (a public https address, or the page on localhost). */
  passkeys_can_add?: boolean
  min_password?: number
  /** Signed in within the last minutes (an account without a password confirms with that). */
  fresh_sign_in?: boolean
  created_at?: string
  last_seen_at?: string | null
  // --- Since konten 1.1.0 ---
  /** Light, dark or as the device says, at the account on every device; `''`: never chosen (the browser's value is
   * taken over once, `POST /api/v1/me/theme/adopt`). The same as `profile.mode`. */
  theme?: '' | ThemeChoice
  /** The box "Address not confirmed yet" stands in the profile (konten `needs_proof`, E23). */
  email_needs_proof?: boolean
}

/** A row of the operator's list of accounts (`GET /api/v1/accounts`). */
export type AccountRow = Me & {
  locked: boolean
  blocked: boolean
  blocked_at: string | null
  has_password: boolean
  email_duplicate: boolean
  self: boolean
  /** Documents in the account's own vault, the trash included. */
  documents: number
  created_at: string
  last_seen_at: string | null
  ai_allowed: boolean
  /** Since konten 1.1.0: deleted, and until `purge_at` (30 days) to bring back. */
  deleted_at?: string | null
  purge_at?: string | null
  /** The storage limit of the account in bytes (none: no limit), and what its documents take. */
  storage_limit?: number | null
  storage_used?: number
  /** What the operator allows the account (`ai`). */
  rights?: string[]
}
/** An invitation not used yet, also one that ran out (`expired`). */
export type Invite = { id: number; email: string; display_name: string; by: string | null; created_at: string; expires_at: string; expired: boolean; mailed: boolean }
/** What a reset of the second factor would take, for the operator's dialog. */
export type FactorResetOverview = { authenticator: boolean; recovery_codes: number; passkeys: { uid: string; name: string }[]; devices: { uid: string; label: string }[]; parts: string[] }
/** What still has access after a password set through a link ("These devices still have access"). */
export type RemainingAccess = { origin: string; access: { id: string; kind: string; label: string; last_used_at: string | null }[] }
/** The form of an invitation as it starts. */
export type InviteForm = { min_password: number; signed_in_as: string | null; display_name: string; name: string; email: string }
/** The setup: display name, username, address, the password twice and the code. */
export type SetupForm = { display_name: string; name: string; email: string; password: string; password_confirm: string; code: string; language: string; update_check?: boolean }
/** The profile's one "Save": what changed, with the own password for a new username or address. */
export type ProfileChange = { display_name?: string; name?: string; email?: string; password?: string }

export type SessionStage = 'full' | 'setup' | 'codes'
/** The first step went through and the account has a second factor: which kinds it may give. */
/** After the password: which second step the account has. ``code: false`` only where the passkey is the second step and no
 * recovery code is left (konten 1.4.0): then there is no field for a code. */
export type SecondFactorWaiting = { second_factor: true; totp: boolean; passkey: boolean; code?: false }

export type SetupState = { needs_setup: boolean; code_required: boolean; signed_in: boolean; version: string; min_password: number; factor_required?: boolean }
/** A button on the sign-in and invitation page: one per active provider, in the order of the operator's list. */
export type ProviderButton = { slug: string; label: string }
export type Methods = { password: boolean; providers: ProviderButton[]; passkeys?: boolean; forgot?: boolean; session_days?: number; second_factor_off?: boolean }
export type SignedSession = { id: string; device: string; label?: string; kind?: string; phone?: boolean; network?: string; created_at: string; last_seen_at: string | null; remember?: boolean; here: boolean; current?: boolean }
export type Passkey = { id: string; name: string; created_at: string; last_used_at: string | null; credential: string }
export type Readiness = { points: { key: string; state: 'ok' | 'warn' | 'bad'; values: Record<string, unknown> }[]; open: number }

// ---- Calls ----------------------------------------------------------------------------------------------------------

export const authApi = {
  setupState: () => api<SetupState>('/api/v1/setup'),
  setup: (form: SetupForm) => api<Me>('/api/v1/setup', { method: 'POST', body: form }),
  methods: () => api<Methods>('/api/v1/auth/methods'),
  login: (name: string, password: string, remember = true) => api<Me | SecondFactorWaiting>('/api/v1/auth/login', { method: 'POST', body: { name, password, remember } }),
  code: (code: string, remember?: boolean) => api<Me>('/api/v1/auth/login/totp', { method: 'POST', body: { code, remember } }),
  /** The recovery codes are kept: the session that set up the second factor becomes a full one. */
  setupDone: () => api<Me>('/api/v1/auth/setup/done', { method: 'POST' }),
  /** New recovery codes while they are being confirmed (a reload lost the ones shown). */
  setupCodes: () => api<{ recovery_codes: string[] }>('/api/v1/auth/setup/codes', { method: 'POST' }),
  sessions: () => api<SignedSession[]>('/api/v1/auth/sessions'),
  endSession: (id: string) => api<void>(`/api/v1/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  logoutOthers: () => api<void>('/api/v1/auth/logout-all', { method: 'POST' }),
  cancelCode: () => api<void>('/api/v1/auth/login/totp/cancel', { method: 'POST' }),
  logout: () => api<void>('/api/v1/auth/logout', { method: 'POST' }),
  me: () => api<Me>('/api/v1/auth/me'),
  language: (language: string) => api<Me>('/api/v1/me/language', { method: 'PUT', body: { language } }),
  preferences: (change: Partial<Profile>) => api<Profile>('/api/v1/me/preferences', { method: 'PUT', body: change }),
  /** Light, dark or as the device says, at the account (konten 1.1.0); `adoptTheme` hands over, once while the
   * account has none, what this browser really kept, raw (`''` for nothing: the server takes nexpaper's default, E45). */
  theme: (theme: ThemeChoice) => api<{ theme: ThemeChoice }>('/api/v1/me/theme', { method: 'PUT', body: { theme } }),
  adoptTheme: (kept: string) => api<{ theme: ThemeChoice }>('/api/v1/me/theme/adopt', { method: 'POST', body: { theme: kept } }),
  profile: (change: ProfileChange) => api<Me>('/api/v1/me/profile', { method: 'PUT', body: change }),
  password: (current: string, next: string, confirm?: string) =>
    api<void>('/api/v1/auth/password', { method: 'PUT', body: { current, new: next, ...(confirm !== undefined ? { password_confirm: confirm } : {}) } }),
  /** The link for the address that waits, once more. */
  emailResend: () => api<Me>('/api/v1/me/email/resend', { method: 'POST' }),
  emailWithdraw: () => api<void>('/api/v1/me/email/pending', { method: 'DELETE' }),
  /** "Per Link bestätigen": a link that proves the address there is (konten 0.3.10, `profiles.prove_email`). */
  emailProve: () => api<Me>('/api/v1/me/email/prove', { method: 'POST' }),
  /** What still has access after a password set through a link; "Disconnect all"; put the list away. */
  access: () => api<RemainingAccess>('/api/v1/auth/access'),
  disconnectAll: () => api<{ disconnected: number }>('/api/v1/auth/access/disconnect', { method: 'POST' }),
  accessSeen: () => api<Me>('/api/v1/auth/access/seen', { method: 'POST' }),
  /** The address a provider offers: take it ("Use the address from …") or not ("No, thanks", for good). */
  takeOffered: (password: string) => api<Me>('/api/v1/oidc/me/address', { method: 'POST', body: { password } }),
  declineOffered: () => api<void>('/api/v1/oidc/me/address', { method: 'DELETE' }),
  /** The form of an invitation, and accepting it. */
  invite: (token: string) => api<InviteForm>(`/api/v1/invite/${encodeURIComponent(token)}`),
  acceptInvite: (token: string, form: { display_name: string; name: string; email: string; password: string; password_confirm: string }) =>
    api<Me>(`/api/v1/invite/${encodeURIComponent(token)}`, { method: 'POST', body: form }),
  /** "Forgot your password?": a link to the address on record, if there is one; the answer is the same either way. */
  forgot: (name: string) => api<{ ok: true }>('/api/v1/auth/forgot', { method: 'POST', body: { name } }),
}

// ---- Sign-in providers (the shared module `vendor/nexoidc`) -----------------------------------------------

/** An entry of the provider list as the operator sees it (never the secret). `managed`: "" by hand, "authentik" by the
 * authentik button. */
export type OidcProvider = {
  id: number
  slug: string
  label: string
  issuer: string
  client_id: string
  has_secret: boolean
  scopes: string
  enabled: boolean
  auto_create: boolean
  trusts_second_factor: boolean
  managed: string
  position: number
  redirect_uri: string
  links: number
  editable: boolean
}
export type OidcProviderForm = {
  label: string
  slug?: string
  issuer: string
  client_id: string
  client_secret: string
  scopes: string
  enabled: boolean
  auto_create: boolean
  trusts_second_factor: boolean
}
export type ProviderImpact = { issuer_change: number; count: number; only: number; only_names: string[] }
export type AuthentikStep = { key: string; ok: boolean; detail: string; reason?: string; status?: number }
/** `count`: with the reason `issuer_change`, how many accounts would have to link again (nothing was changed). */
export type AuthentikResult = {
  ok: boolean
  steps: AuthentikStep[]
  links_dropped: number
  count?: number
  /** The public address the run stored (the card's suggestion, confirmed); it stays even when a later step failed. */
  public_url?: string
  /** With the reason `public_url_needed`: what the card shows about the address (the same as `oidcApi.address`). */
  address?: AuthentikAddress
}
/** What the server asks before a new public address leaves redirect addresses behind (409 `public_url_change`). */
export type AddressQuestion = { count: number; address: string; hand: number }
/** An active provider on the account page: the row of the shared sign-in module, and the address the provider knows when
 * it is not the account's. */
export type MyProvider = MyOidcProvider & { address: string | null }
/** Which account is linked to which provider, for the marks in the operator's account list. */
export type AccountLink = { account_id: number; provider_id: number; slug: string; label: string }

/** Server › Sign-in from the shared account module (konten 1.1.0): its switches, the public address and "Ready for the
 * internet?" in the module's form. */
export type SignInSettingsView = {
  password_login: boolean
  factor_required: boolean
  passkeys_allowed: boolean
  password_may_go_off: boolean
  factor_may_go_on: boolean
  second_factor_off?: boolean
  public_url: string
  public_url_effective: string
  operator_has_password: boolean
}

export const signInApi = {
  read: () => api<SignInSettingsView>('/api/v1/server/sign-in'),
  save: (change: Partial<Pick<SignInSettingsView, 'password_login' | 'factor_required' | 'passkeys_allowed'>>, password = '') =>
    api<SignInSettingsView>('/api/v1/server/sign-in', { method: 'PUT', body: { ...change, ...(password ? { password } : {}) } }),
  readiness: () => api<import('../vendor/nexkonten/konten').Readiness>('/api/v1/server/readiness'),
}

export const oidcApi = {
  providers: () => api<OidcProvider[]>('/api/v1/oidc/admin/providers'),
  addProvider: (form: OidcProviderForm) => api<OidcProvider>('/api/v1/oidc/admin/providers', { method: 'POST', body: form }),
  saveProvider: (id: number, form: OidcProviderForm) => api<OidcProvider & { dropped: number }>(`/api/v1/oidc/admin/providers/${id}`, { method: 'PUT', body: form }),
  removeProvider: (id: number) => api<ProviderImpact>(`/api/v1/oidc/admin/providers/${id}`, { method: 'DELETE' }),
  providerImpact: (id: number, issuer = '') => api<ProviderImpact>(`/api/v1/oidc/admin/providers/${id}/impact`, { query: issuer ? { issuer } : {} }),
  orderProviders: (ids: number[]) => api<ProviderButton[]>('/api/v1/oidc/admin/providers/order', { method: 'PUT', body: { ids } }),
  links: () => api<AccountLink[]>('/api/v1/oidc/admin/links'),
  /** The operator takes an account's link away, with the own password. */
  unlinkAccount: (account: number, provider: number, current_password: string) =>
    api<void>(`/api/v1/oidc/admin/accounts/${account}/links/${provider}`, { method: 'DELETE', body: { current_password } }),
  /**
   * `confirm_issuer_change`: the answer to the question the button stops at when another issuer takes the links.
   * `public_url`: the suggested address ("Use it and set up"), only sent while nexpaper has none.
   */
  authentik: (url: string, token: string, confirm_issuer_change = false, public_url = '') =>
    api<AuthentikResult>('/api/v1/oidc/authentik/setup', { method: 'POST', body: { url, token, confirm_issuer_change, ...(public_url ? { public_url } : {}) } }),
  /** What the authentik card shows about the public address. */
  address: () => api<AuthentikAddress>('/api/v1/oidc/authentik/address'),
  /** "Use it only": the address becomes the public one; 409 `public_url_change` asks first, `confirm` answers it. */
  saveAddress: (public_url: string, confirm = false) => api<AuthentikAddress>('/api/v1/oidc/authentik/address', { method: 'POST', body: { public_url, confirm } }),
  mine: () => api<MyProvider[]>('/api/v1/oidc/me'),
  link: (slug: string, password: string) => api<{ url: string }>(`/api/v1/oidc/${encodeURIComponent(slug)}/link`, { method: 'POST', body: { password } }),
  unlink: (slug: string) => api<void>(`/api/v1/oidc/${encodeURIComponent(slug)}/link`, { method: 'DELETE' }),
  /** The address the provider knows becomes the own one (not confirmed: the link that confirms it is a step of its own). */
  takeAddress: (slug: string, password: string) => api<Me>('/api/v1/oidc/me/address', { method: 'POST', body: { slug, password } }),
}

/** The address a provider's button leads to (a full page load: the browser leaves for the provider). `fresh`: the
 * provider asks for the sign-in again instead of passing its running session through (`lib/signInAgain`). */
export function providerStart(slug: string, extra: { invite?: string; next?: string; fresh?: boolean } = {}): string {
  const query = new URLSearchParams()
  if (extra.invite) query.set('invite', extra.invite)
  if (extra.next && extra.next !== '/') query.set('next', extra.next)
  if (extra.fresh) query.set('fresh', '1')
  const text = query.toString()
  return `/api/v1/oidc/${encodeURIComponent(slug)}/start${text ? `?${text}` : ''}`
}

export const passkeyApi = {
  list: () => api<Passkey[]>('/api/v1/auth/passkeys'),
  begin: () => api<{ options: string }>('/api/v1/auth/passkeys/begin', { method: 'POST' }),
  add: (credential: unknown, name: string, password: string) =>
    api<{ passkey: Passkey; recovery_codes: string[] | null; account: Me }>('/api/v1/auth/passkeys', { method: 'POST', body: { credential, name, password } }),
  remove: (id: string, password: string) => api<Me>(`/api/v1/auth/passkeys/${encodeURIComponent(id)}/remove`, { method: 'POST', body: { password } }),
  signInBegin: () => api<{ options: string }>('/api/v1/auth/passkey/begin', { method: 'POST' }),
  signIn: (credential: unknown, remember: boolean) => api<Me>('/api/v1/auth/passkey', { method: 'POST', body: { credential, remember } }),
}

/** The calls the module's boxes of "Sign-in and security" use (konten 1.4.0, `SecurityBoxes`); the routes stay these. */
export const securityCalls: SecurityCalls = {
  totpWaiting: () =>
    api<{ waiting: boolean } & Partial<Enrolment>>('/api/v1/auth/totp/setup').then((held) =>
      held.waiting && held.secret && held.qr_svg ? { secret: held.secret, qr_svg: held.qr_svg, uri: held.uri, expires_at: held.expires_at } : null,
    ),
  totpBegin: () => api<Enrolment>('/api/v1/auth/totp/begin', { method: 'POST' }),
  totpConfirm: (code, password) => api<{ recovery_codes: string[] | null }>('/api/v1/auth/totp/confirm', { method: 'POST', body: { code, password } }),
  totpDisable: (password) => api<Me>('/api/v1/auth/totp/disable', { method: 'POST', body: { password } }),
  recoveryCodes: (password) => api<{ recovery_codes: string[] }>('/api/v1/auth/totp/recovery', { method: 'POST', body: { password } }),
  passkeys: () => passkeyApi.list().then((keys) => keys.map((key) => ({ uid: key.id, name: key.name, created_at: key.created_at, last_used_at: key.last_used_at }))),
  passkeyBegin: () => passkeyApi.begin(),
  // nexpaper's server takes the own password with the browser's answer (`POST /api/v1/auth/passkeys`), not at the start.
  passkeyFinish: (_step, credential, name, password) => passkeyApi.add(credential, name, password),
  passkeyRemove: (uid, password) => passkeyApi.remove(uid, password),
  sessions: () =>
    authApi.sessions().then((rows) =>
      rows.map((row) => ({
        uid: row.id,
        label: row.device,
        device: row.kind === 'device',
        phone: Boolean(row.phone),
        current: row.here,
        created_at: row.created_at,
        last_seen_at: row.last_seen_at,
        // The network it signed in from (an IPv4 /24, an IPv6 /48, the own one said so), never the address itself.
        address: row.network,
      })),
    ),
  endSession: (uid) => authApi.endSession(uid),
  access: () => authApi.access().then((answer) => answer.access),
  disconnectAll: () => authApi.disconnectAll(),
  accessSeen: () => authApi.accessSeen(),
}

export type ApiKey = {
  id: number
  name: string
  /** `read`: programs that read; `upload`: a scanner or a script that brings files in and reads nothing. */
  scope: 'read' | 'upload'
  prefix: string
  created_at: string
  last_used_at: string | null
  expires_at: string | null
  blocked: boolean
}
/** What the operator sees of a key: whose it is, what it is called and its first characters, never the key. */
export type AnyApiKey = ApiKey & { account: string }

/** API keys for programs: reading, or bringing files in. */
export const apiKeysApi = {
  list: () => api<{ allowed: boolean; keys: ApiKey[] }>('/api/v1/api-keys'),
  make: (name: string, days: number | null, scope: ApiKey['scope'] = 'read') =>
    api<{ key: ApiKey; secret: string }>('/api/v1/api-keys', { method: 'POST', body: { name, days, scope } }),
  remove: (id: number) => api<void>(`/api/v1/api-keys/${id}`, { method: 'DELETE' }),
  /** The operator allows API keys for everybody (the switch under Settings, API). */
  allow: () => api<unknown>('/api/v1/settings', { method: 'PUT', body: { api_keys_allowed: true } }),
  every: () => api<AnyApiKey[]>('/api/v1/admin/api-keys'),
  block: (id: number) => api<AnyApiKey>(`/api/v1/admin/api-keys/${id}/block`, { method: 'POST' }),
}

// ---- The phone: pairing, apps, the quick upload, the iPhone shortcut ---------------------------------------------------

/** What an app asks for (OAuth 2 with PKCE), as the address of `/oauth/authorize` carries it. */
export type OAuthAsk = {
  client_id: string
  redirect_uri: string
  response_type: string
  code_challenge: string
  code_challenge_method: string
  state: string
  device_name: string
}
export type OAuthAsked = { client_id: string; client_name: string; device_name: string; redirect_uri: string }

export const oauthApi = {
  check: (ask: OAuthAsk) => api<OAuthAsked>('/api/v1/oauth/authorize', { query: ask }),
  answer: (ask: OAuthAsk, allow: boolean) => api<{ redirect: string }>('/api/v1/oauth/authorize', { method: 'POST', body: { ...ask, allow } }),
}

export type QuickVault = { id: number; name: string; icon: string; mine: boolean }
/** What the quick upload of a phone shows. */
export type Quick = { target_vault_id: number; vaults: QuickVault[]; recent: DocumentInfo[]; inbox: number; processing: number }
export type Shortcut = { link: string; address: string; upload_url: string }

export const phoneApi = {
  quick: () => api<Quick>('/api/v1/quick'),
  shortcut: () => api<Shortcut>('/api/v1/shortcut'),
  shortcutLink: () => api<{ link: string }>('/api/v1/settings/shortcut'),
  setShortcutLink: (link: string) => api<{ link: string }>('/api/v1/settings/shortcut', { method: 'PUT', body: { link } }),
}

/** The password for an upload rides in a header, as base64 of its UTF-8: a header carries no umlauts. */
export function passwordHeader(password: string): string {
  let bytes = ''
  for (const byte of new TextEncoder().encode(password)) bytes += String.fromCharCode(byte)
  return btoa(bytes)
}

export function avatarUrl(person: { id: number; avatar: string | null }): string | null {
  return person.avatar ? `/api/v1/avatars/${person.id}?v=${encodeURIComponent(person.avatar)}` : null
}

// ---- The AI ---------------------------------------------------------------------------------------------------------

export type AiProvider = 'none' | 'local' | 'openai' | 'messages'
/** What a person may know about the AI: whether there is one for them (`available`), of which kind, the host the text
 * goes to for a service on the internet (`to`), and the own switch (`mine`). */
export type AiState = { provider: AiProvider; to: string; model: string; mine: boolean; allowed?: boolean; available: boolean; skip_personal?: boolean }
export type AiSettings = { provider: AiProvider; url: string; model: string; key_set: boolean; skip_personal?: boolean; daily_limit?: number; used_today?: number; instructions?: string }
export type AiModel = { id: string; name: string }

export const aiApi = {
  state: () => api<AiState>('/api/v1/ai'),
  settings: () => api<AiSettings>('/api/v1/settings/ai'),
  save: (change: Partial<Omit<AiSettings, 'key_set'>> & { key?: string }) => api<AiSettings>('/api/v1/settings/ai', { method: 'PUT', body: change }),
  models: (typed: { provider?: AiProvider; url?: string; key?: string }) => api<AiModel[]>('/api/v1/settings/ai/models', { method: 'POST', body: typed }),
  probe: () => api<{ seconds: number }>('/api/v1/settings/ai/probe', { method: 'POST' }),
}

// ---- Web Push -------------------------------------------------------------------------------------------------------

export type PushDevice = { id: string; name: string; phone: boolean; since: string; last: string | null }
export type PushState = { key: string; devices: PushDevice[] }
export type PushResult = { sent: number; gone: number; failed: number }
export type PushSettings = { devices: number; key: string; contact: string; contact_used: string; known: string[]; hosts: string[] }

/** Web Push: the own devices and a probe; the operator's card. */
export const pushApi = {
  state: () => api<PushState>('/api/v1/push'),
  add: (subscription: { endpoint: string; p256dh: string; auth: string; installed: boolean }) =>
    api<PushDevice>('/api/v1/push/devices', { method: 'POST', body: subscription }),
  lookup: (endpoint: string) => api<{ id: string | null }>('/api/v1/push/devices/lookup', { method: 'POST', body: { endpoint } }),
  rename: (id: string, name: string) => api<PushDevice>(`/api/v1/push/devices/${encodeURIComponent(id)}`, { method: 'PUT', body: { name } }),
  remove: (id: string) => api<void>(`/api/v1/push/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  probe: () => api<PushResult>('/api/v1/push/test', { method: 'POST' }),
  settings: () => api<PushSettings>('/api/v1/settings/push'),
  saveSettings: (change: { contact?: string; hosts?: string[] }) => api<PushSettings>('/api/v1/settings/push', { method: 'PUT', body: change }),
  renew: (current_password: string) => api<PushSettings>('/api/v1/settings/push/renew', { method: 'POST', body: { current_password } }),
}

// ---- Vaults, documents, sharing -----------------------------------------------------------------------------------------

export type VaultRight = 'read' | 'edit' | 'manage'
export type Person = { id: number; name: string; display_name: string }
export type VaultMember = { user_id: number; name: string; display_name: string; right: VaultRight }
export type Vault = {
  id: number
  name: string
  icon: string
  /** The person whose own vault this is; none for a shared one. */
  personal_of: number | null
  my_right: VaultRight
  documents: number
  size: number
  members: VaultMember[]
  /** The name the vault gives the reference field of its documents (#13); empty: the default of the language. */
  reference_name?: string
  /** The vault does not show the reference field (a document that has a value still shows it). */
  reference_hidden?: boolean
}
/** `vault_id` is the vault a kind belongs to; empty for the kinds of the whole server. */
export type DocumentKind = { id: number; key: string; name: string; hue: number; position: number; vault_id?: number | null; keep_years?: number | null; auto_trash?: boolean }
export type DocumentInfo = {
  id: number
  vault_id: number
  owner: Person | null
  title: string
  sender: { id: number; name: string } | null
  kind: DocumentKind | null
  date: string | null
  /** In cents. */
  amount: number | null
  currency: string
  /** One free reference ("Aktenzeichen", #13); empty when there is none. */
  reference?: string
  tags: string[]
  dates: DocumentDate[]
  pages: number
  source: string
  status: 'processing' | 'inbox' | 'filed' | 'trash'
  added_at: string
  trashed_at: string | null
  trash_ends_at: string | null
  change_seq: number
  current_version: number
  my_right: VaultRight
  /** Seen only because it was shared with the person. */
  via_share: boolean
  can_share: boolean
  notes: number
  /** Why reading the file failed (`encrypted`, `broken`, `too_many_pages`, `too_large`, `timeout`, `failed`); empty when all is well. */
  process_error: string
  /** A document the person may see that this one repeats (`same`) or looks like (`similar`). */
  duplicate: { document_id: number; title: string; kind: 'same' | 'similar' } | null
  /** Where the proposals of the inbox came from, per field (`rule`, `ai`, `einvoice`, `text`, `default`, `last_time`;
   * `person` for a field the person changed since). */
  suggest?: Record<string, string>
  /** For who may share it: people it is shared with, links to the outside that work now; empty for everybody else. */
  share_count?: number | null
  link_count?: number | null
  /** The format of the e-invoice it carries (`ZUGFeRD (EN 16931)`, `XRechnung (UBL)` ...); empty when none. */
  einvoice?: string
  /** A split at blank separator pages is proposed (the page tools). */
  split_suggested?: boolean
  /** What the check of the files found: `missing` (a file is gone from the disk), `changed` (a file no longer has its
   * checksum); empty or left out when all is well. */
  files_state?: '' | 'missing' | 'changed'
  /** The nightly task will put it in the trash by itself (or will once it is filed from the inbox): its kind has the
   * switch on, its keeping time is over and it was not put there before (one a person restored is left alone). */
  auto_trash_due?: boolean
  /** It is in the trash because the task put it there, not a person. */
  auto_trashed?: boolean
  /** Something the person can see goes with it ("Gehört zu"); never counts what they cannot see. */
  has_related?: boolean
  /** The person pinned it (K1, "Angeheftet"); only for them. */
  pinned?: boolean
  /** The vault's note on the sender (K1, "Merkzettel"): empty when there is none, `null` for somebody who sees the
   * document through a share alone, and without a sender. */
  sender_memo?: string | null
  /** For who may change it (N2b): a link to the outside that works shows it, as its own document or as a further one.
   * Only yes or no; false for who may only read. The page tools ask before they change it. */
  shown_outside?: boolean
  /** The original of the current version is an encrypted PDF: `password` (it needs one to be opened) or `restricted`
   * (only printing or changing it is locked); empty else. The view and the tools take the PDF opened. */
  original_protected?: ProtectedOriginal
}
export type DocumentShare = { user: Person; right: 'read' | 'edit'; created_at: string }
export type DocumentLink = {
  id: number
  document_id: number
  recipient: string
  until: string
  allow_download: boolean
  opened_count: number
  last_opened_at: string | null
  created_at: string
  created_by: Person | null
  revoked_at: string | null
  /** `ended`: the person who made it may no longer share the document. */
  status: 'active' | 'expired' | 'revoked' | 'off' | 'ended'
  /** The caller may copy the address again (the person who made it, the managers of the vault). */
  can_copy: boolean
  /** How many further documents the link shows beside its own (N2). */
  also_count?: number
}
export type LinkMade = DocumentLink & { token: string; url: string }
/** A link of another document that shows this one too (N2); the other document only when the person may see it. */
export type ShownThrough = { id: number; recipient: string; until: string; created_by: Person | null; document_id: number | null; document_title: string | null }
/** A further document behind a link, as the page without an account sees it. */
export type PublicAlso = { id: number; title: string; kind: string | null; date: string | null; pages: number; has_file: boolean; viewable: boolean; has_pages: boolean }
export type MyLink = DocumentLink & { document_title: string }
export type SharingRules = { links_allowed: boolean; link_max_days: number }
export type SharingOverview = { open_links: number; people: number; next_end: string | null }
export type PublicLink = {
  shared_by: string
  recipient: string
  title: string
  sender: string | null
  kind: string | null
  date: string | null
  pages: number
  until: string
  allow_download: boolean
  has_file: boolean
  /** The file can be fetched and the browser shows it in place. */
  viewable: boolean
  /** The pages can be had as pictures. */
  has_pages: boolean
  /** Further documents the link shows ("Gehört dazu"), each under `/l/<token>/also/<id>/`. */
  also?: PublicAlso[]
}
export type AccountLeaving = {
  documents: number
  sole_manager_of: { id: number; name: string }[]
  /** `you_see`: the operator is in that vault and would see the documents put there. */
  shared_vaults: { id: number; name: string; you_see: boolean }[]
  /** The people whose own vault the operator is in, the operator included. */
  heirs_you_see: number[]
}
export type DocumentsChoice = 'transfer_to_user' | 'transfer_to_vault' | 'delete_documents'

export const vaultsApi = {
  list: () => api<Vault[]>('/api/v1/vaults'),
  create: (name: string, icon: string) => api<Vault>('/api/v1/vaults', { method: 'POST', body: { name, icon } }),
  setMember: (vault: number, user: number, right: VaultRight) => api<Vault>(`/api/v1/vaults/${vault}/members/${user}`, { method: 'PUT', body: { right } }),
  /** Everybody in the vault at once, in one write: a refusal changes nothing. */
  setMembers: (vault: number, members: { user_id: number; right: VaultRight }[]) => api<Vault>(`/api/v1/vaults/${vault}/members`, { method: 'PUT', body: { members } }),
  removeMember: (vault: number, user: number) => api<void>(`/api/v1/vaults/${vault}/members/${user}`, { method: 'DELETE' }),
  /** The reference field of the vault (#13): its name (empty: the default) and whether it is hidden. `manage`, the own
   * vault too. */
  change: (vault: number, change: { reference_name?: string; reference_hidden?: boolean }) => api<Vault>(`/api/v1/vaults/${vault}`, { method: 'PATCH', body: change }),
  /** A shared vault goes; the documents in it (the trash included) to ``moveTo``, which an empty vault does not need. */
  remove: (vault: number, moveTo: number | null) => api<void>(`/api/v1/vaults/${vault}${moveTo ? `?move_to=${moveTo}` : ''}`, { method: 'DELETE' }),
  people: () => api<Person[]>('/api/v1/people'),
}

export const documentsApi = {
  retry: (id: number) => api<DocumentInfo>(`/api/v1/documents/${id}/retry`, { method: 'POST' }),
  list: (query: { vault_id?: number; status?: string; after?: number; limit?: number; via_share?: boolean } = {}) =>
    api<{ items: DocumentInfo[]; next: number | null }>('/api/v1/documents', { query }),
  read: (id: number) => api<DocumentInfo>(`/api/v1/documents/${id}`),
}

// ---- The inbox as a list (a page at a time) and the numbers of the menu -----------------------------------------------

export type InboxQuery = { vault_id?: number; shared?: boolean; q?: string; sender?: string; kind_id?: number; source?: string; owner_id?: number; sort?: 'new' | 'old' | 'date'; limit?: number; offset?: number }
export type InboxPage = {
  items: DocumentInfo[]
  /** What the filters (the vault too) find. */
  total: number
  /** By vault id: how many each vault shows under the same filters apart from the vault. */
  counts: Record<string, number>
  /** How many more come through a share of the document alone (they belong to no vault of the person's). */
  shared?: number
  all: number
  reading: number
  /** Per document id of `items`: what is proposed to go with it, at most three; only documents with a proposal. */
  related?: Record<string, RelatedSuggestion[]>
}
export type MenuCounts = { inbox: number; reading: number; trash: number; deadlines?: number; deadlines_overdue?: number }
export type FiledMany = { filed: number[]; failed: { id: number; code: string }[] }

export const inboxApi = {
  list: (query: InboxQuery = {}) => api<InboxPage>('/api/v1/inbox', { query: query as Record<string, string | number | undefined> }),
  counts: () => api<MenuCounts>('/api/v1/counts'),
  /** Files many at once with a vault, a kind and tags for all of them; each is checked on its own. At most 200. */
  file: (body: { ids: number[]; vault_id?: number; kind_id?: number; add_tags?: string[] }) => api<FiledMany>('/api/v1/inbox/file', { method: 'POST', body }),
  /** What working the proposals out again would change, at most 100 documents an answer; nothing is changed. Without
   * `ids` the whole inbox; `after` is the `next` of the answer before. */
  lookAgain: (body: { ids?: number[]; after?: number }) => api<SortAgainLook>('/api/v1/inbox/sort-again/preview', { method: 'POST', body }),
  /** Works the proposals of these documents out again and keeps them (at most 1000). */
  sortAgain: (body: { ids: number[] }) => api<SortAgainDone>('/api/v1/inbox/sort-again', { method: 'POST', body }),
}

/** One document whose proposals would change: the fields, where the new values come from, before and after
 * (`after` is `null` when a rule would move it to a vault the person does not reach). */
export type SortAgainItem = { fields: string[]; origins: Record<string, string>; before: DocumentInfo; after: DocumentInfo | null }
export type SortAgainLook = { items: SortAgainItem[]; looked_at: number; total: number; next: number | null }
export type SortAgainDone = { changed: number[]; moved: number; unchanged: number; skipped: number; failed: number }

// ---- Uploads ----------------------------------------------------------------------------------------------------------

/** What became of one file of a browser upload. */
export type UploadResult = {
  filename: string
  status: 'accepted' | 'rejected'
  document: DocumentInfo | null
  error: { code: string; message: string; max_mb?: number } | null
  http_status: number | null
  duplicate: { document_id: number; title: string; kind: 'same' | 'similar' } | null
}
/** An upload in pieces, as the server keeps it. */
export type UploadState = { id: string; state: 'open' | 'finishing' | 'done'; size: number; received: number; chunk_size: number; max_piece: number; expires_at: string; document_id: number | null }
export type UploadStart = { exists: boolean; upload: UploadState | null; document: { id: number; title: string; status: string } | null }
export type UploadFinished = { document: DocumentInfo; duplicate: UploadResult['duplicate']; created: boolean }

/** Where an upload goes and where it came from; left out: the person's own choice, and a browser's upload. */
export type UploadTarget = { vaultId?: number | null; source?: 'camera' | 'share' }

export const uploadsApi = {
  /** Several small files in one request; each has its own result. When none is taken the server answers with the error of
   * the first (an `ApiError` whose `values.items` has all results). */
  send: (files: File[], signal?: AbortSignal, target: UploadTarget = {}) => {
    const form = new FormData()
    for (const file of files) form.append('file', file, file.name)
    const query = { ...(target.vaultId ? { vault_id: target.vaultId } : {}), ...(target.source ? { source: target.source } : {}) }
    return api<{ items: UploadResult[] }>('/api/v1/documents', { method: 'POST', form, signal, query })
  },
  start: (file: { name: string; size: number }, sha256: string, signal?: AbortSignal, target: UploadTarget = {}) =>
    api<UploadStart>('/api/v1/uploads', {
      method: 'POST',
      body: { filename: file.name, size: file.size, sha256, ...(target.vaultId ? { vault_id: target.vaultId } : {}), ...(target.source ? { source: target.source } : {}) },
      signal,
    }),
  state: (id: string, signal?: AbortSignal) => api<UploadState>(`/api/v1/uploads/${encodeURIComponent(id)}`, { signal }),
  piece: (id: string, offset: number, bytes: Blob, signal?: AbortSignal) =>
    api<UploadState>(`/api/v1/uploads/${encodeURIComponent(id)}`, { method: 'PUT', query: { offset }, raw: bytes, headers: { 'Content-Type': 'application/octet-stream' }, signal }),
  finish: (id: string, signal?: AbortSignal) => api<UploadFinished>(`/api/v1/uploads/${encodeURIComponent(id)}/finish`, { method: 'POST', signal }),
  cancel: (id: string) => api<void>(`/api/v1/uploads/${encodeURIComponent(id)}`, { method: 'DELETE' }),
}

export const sharingApi = {
  rules: () => api<SharingRules>('/api/v1/sharing'),
  overview: () => api<SharingOverview>('/api/v1/sharing/overview'),
  myLinks: () => api<MyLink[]>('/api/v1/links'),
  shares: (document: number) => api<DocumentShare[]>(`/api/v1/documents/${document}/shares`),
  share: (document: number, user: number, right: 'read' | 'edit') => api<DocumentShare>(`/api/v1/documents/${document}/shares/${user}`, { method: 'PUT', body: { right } }),
  unshare: (document: number, user: number) => api<void>(`/api/v1/documents/${document}/shares/${user}`, { method: 'DELETE' }),
  links: (document: number) => api<DocumentLink[]>(`/api/v1/documents/${document}/links`),
  makeLink: (document: number, recipient: string, days: number, allow_download: boolean, also: number[] = []) =>
    api<LinkMade>(`/api/v1/documents/${document}/links`, { method: 'POST', body: { recipient, days, allow_download, ...(also.length ? { also } : {}) } }),
  /** The links of other documents that show this one too (who may see the links of this document). */
  shownThrough: (document: number) => api<ShownThrough[]>(`/api/v1/documents/${document}/shown-through`),
  /** Takes this document out of a link of another document; it can only be shown again by a new link. */
  takeOut: (document: number, item: number) => api<void>(`/api/v1/documents/${document}/shown-through/${item}`, { method: 'DELETE' }),
  revokeLink: (document: number, link: number) => api<void>(`/api/v1/documents/${document}/links/${link}`, { method: 'DELETE' }),
  /** The address of a link again, to copy (the history notes it). */
  address: (document: number, link: number) => api<{ url: string }>(`/api/v1/documents/${document}/links/${link}/address`, { method: 'POST' }),
  /** What somebody without an account sees behind a link; no sign-in. */
  open: (token: string) => api<PublicLink>(`/api/v1/l/${encodeURIComponent(token)}`),
}

export const accountsApi = {
  list: () => api<AccountRow[]>('/api/v1/accounts'),
  rename: (id: number, name: string, current_password: string) =>
    api<Me>(`/api/v1/accounts/${id}/name`, { method: 'PUT', body: { name, current_password } }),
  displayName: (id: number, name: string, current_password: string) =>
    api<Me>(`/api/v1/accounts/${id}/display-name`, { method: 'PUT', body: { name, current_password } }),
  removeEmail: (id: number, current_password: string) => api<Me>(`/api/v1/accounts/${id}/email`, { method: 'DELETE', body: { current_password } }),
  role: (id: number, role: 'operator' | 'member', current_password: string) =>
    api<Me>(`/api/v1/accounts/${id}/role`, { method: 'PUT', body: { role, current_password } }),
  block: (id: number, current_password: string) => api<void>(`/api/v1/accounts/${id}/block`, { method: 'POST', body: { current_password } }),
  unblock: (id: number, current_password: string) => api<void>(`/api/v1/accounts/${id}/unblock`, { method: 'POST', body: { current_password } }),
  signOut: (id: number) => api<void>(`/api/v1/accounts/${id}/sign-out`, { method: 'POST' }),
  permissions: (id: number, ai_allowed: boolean) => api<{ ai_allowed: boolean }>(`/api/v1/accounts/${id}/permissions`, { method: 'PUT', body: { ai_allowed } }),
  resetLink: (id: number, days: number, current_password: string, send = true) =>
    api<{ sent: boolean; email?: string; link?: string; expires_at: string }>(`/api/v1/accounts/${id}/reset-link`, { method: 'POST', body: { days, current_password, send } }),
  resetOverview: (id: number) => api<FactorResetOverview>(`/api/v1/accounts/${id}/totp/reset`),
  resetSecondFactor: (id: number, current_password: string, disconnect_devices: boolean, remove_passkeys: boolean) =>
    api<Me>(`/api/v1/accounts/${id}/totp/reset`, { method: 'POST', body: { current_password, disconnect_devices, remove_passkeys } }),
  /** How many documents the account's own vault holds, and what would keep it from being deleted. */
  leaving: (id: number) => api<AccountLeaving>(`/api/v1/accounts/${id}/leaving`),
  remove: (id: number, body: { current_password: string; confirm_name: string; documents?: DocumentsChoice; target_user_id?: number; target_vault_id?: number }) =>
    api<void>(`/api/v1/accounts/${id}`, { method: 'DELETE', body }),
  /** Since konten 1.1.0: the storage limit of an account in bytes (null: none), and bringing a deleted one back within
   * its 30 days; both with the operator's own password. */
  limit: (id: number, limit: number | null, current_password: string) =>
    api<AccountRow>(`/api/v1/accounts/${id}/storage-limit`, { method: 'PUT', body: { limit, current_password } }),
  restore: (id: number, current_password: string) => api<AccountRow>(`/api/v1/accounts/${id}/restore`, { method: 'POST', body: { current_password } }),
}

export const invitesApi = {
  list: () => api<Invite[]>('/api/v1/invites'),
  make: (body: { email: string; display_name: string; days: number; send: boolean }) =>
    api<Invite & { link: string; sent: boolean }>('/api/v1/invites', { method: 'POST', body }),
  withdraw: (id: number) => api<void>(`/api/v1/invites/${id}`, { method: 'DELETE' }),
}

// --- Inputs: the intake folder and the mailbox ---------------------------------------------------------------

export type MailLast = { at: string | null; ok: boolean; code: string; mails: number; files: number; unknown: number; skipped?: number; flagged?: number; deferred?: number; texts?: number }
export type IntakeSettings = {
  folder: { on: boolean; path: string; used: string; problem: string; people: { name: string; display_name: string; path: string; problem?: string }[]; operator: string }
  mail: {
    on: boolean
    host: string
    port: number
    security: 'tls' | 'starttls' | 'none'
    user: string
    password_set: boolean
    address: string
    folder: string
    after: 'read' | 'move' | 'delete'
    private: boolean
    drop_unknown: boolean
    auth_server: string
    last: MailLast
    /** Mails with nothing to take become a document of their text (confirmed senders and plus addresses only). */
    text?: boolean
  }
}
export type IntakeChange = Partial<{
  folder_on: boolean
  folder_path: string
  mail_on: boolean
  mail_host: string
  mail_port: number
  mail_security: 'tls' | 'starttls' | 'none'
  mail_user: string
  mail_password: string
  mail_address: string
  mail_folder: string
  mail_after: 'read' | 'move' | 'delete'
  mail_private: boolean
  mail_drop_unknown: boolean
  mail_auth_server: string
  mail_text: boolean
}>
export type MailFetched = { mails: number; files: number; unknown: number; passed: number; more: boolean; skipped: number; flagged: number; deferred: number; dropped: number; after: string; texts?: number }
export type MailSenderRow = { id: number; address: string; confirmed: boolean; until: string | null }
export type MyIntake = {
  mail_on: boolean
  mail_address: string
  plus_address: string
  account_address: string
  senders: MailSenderRow[]
  folder_on: boolean
  folder: string
  can_confirm: boolean
  /** After a rename: the plus addresses and subfolders of the former names, which still reach the account. */
  former?: string[]
}
export type DocumentOrigin = { source: string; unknown: boolean; sender: string; subject: string; folder: string; file: string; at: string | null }

export const intakeApi = {
  settings: () => api<IntakeSettings>('/api/v1/settings/intake'),
  save: (change: IntakeChange) => api<IntakeSettings>('/api/v1/settings/intake', { method: 'PUT', body: change }),
  testMail: () => api<{ mails: number; after: 'read' | 'move' | 'delete' }>('/api/v1/settings/intake/mail/test', { method: 'POST' }),
  fetchMail: () => api<MailFetched>('/api/v1/settings/intake/mail/fetch', { method: 'POST' }),
  mine: () => api<MyIntake>('/api/v1/me/intake'),
  addSender: (address: string) => api<MailSenderRow>('/api/v1/me/mail-senders', { method: 'POST', body: { address } }),
  removeSender: (id: number) => api<void>(`/api/v1/me/mail-senders/${id}`, { method: 'DELETE' }),
  /** The link in the mail to a sender address; no sign-in. */
  senderLink: (token: string) => api<{ name: string; address: string }>(`/api/v1/mail-senders/confirm/${encodeURIComponent(token)}`),
  confirmSender: (token: string) => api<{ name: string; address: string }>(`/api/v1/mail-senders/confirm/${encodeURIComponent(token)}`, { method: 'POST' }),
  /** Where a document came from (the folder or the mailbox), for the inbox. */
  origin: (document: number) => api<DocumentOrigin>(`/api/v1/documents/${document}/origin`),
}

/** The text recognition (Settings, Storage). */
export type OcrSettings = {
  languages: string[]
  offered: string[]
  straighten: boolean
  blank_pages: boolean
  jobs: number
  /** ocrmypdf and Tesseract are installed on this server. */
  available: boolean
  running: number
  waiting: number
  seconds_per_page: number | null
  /** The longest the recognition of one document may take, in seconds. */
  max_seconds: number
  /** From this many pages a document waits long for its text (the inbox says so: `ocr.longDocument`). */
  long_document_pages: number
}

export const ocrApi = {
  read: () => api<OcrSettings>('/api/v1/settings/ocr'),
  save: (change: Partial<Pick<OcrSettings, 'languages' | 'straighten' | 'blank_pages' | 'jobs' | 'max_seconds'>>) => api<OcrSettings>('/api/v1/settings/ocr', { method: 'PUT', body: change }),
}

/** A range [start, end) in UTF-16 code units, as JavaScript counts a string. */
export type Mark = [number, number]
export type SearchHit = {
  document: DocumentInfo
  title_marks: Mark[]
  sender_marks: Mark[]
  excerpt: { text: string; marks: Mark[]; source: 'text' | 'notes' } | null
}
export type SearchResult = {
  items: SearchHit[]
  total: number
  next: string | null
  understood: { words: string[]; phrases: string[]; kinds: string[]; senders: string[]; tags: string[]; amounts: { op: '<' | '>' | '='; cents: number }[]; deadlines?: (string | number)[]; references?: string[] }
}
export type SearchFilters = {
  vault_id?: number
  kind_id?: number
  owner_id?: number
  sender?: string
  tag?: string
  date_from?: string
  date_to?: string
  status?: 'processing' | 'inbox' | 'filed'
  trash?: boolean
  /** Only what was shared with the person one by one (true), or only what lies in their vaults (false). */
  via_share?: boolean
  /** Only documents with a deadline that is open, overdue, done, or open within that many days (`30`). */
  deadline?: string
  /** `expired`: only filed documents whose keeping time is over, in the vaults where the person may change things. */
  keep?: 'expired'
  cursor?: string
  limit?: number
}
export type VersionText = { version: number; state: 'done' | 'pending' | 'none'; pages: string[]; ocr_pages: number; languages: string; long_document_pages?: number }
/** A date written in the text, and what the text says it is (issue #9): of the document, due, the start or end of a span, or no word. */
export type FoundDate = { date: string; role: 'date' | 'due' | 'period' | '' }
export type FoundDates = { version: number; state: 'done' | 'pending' | 'none'; dates: FoundDate[] }

/** The orders of a numbered page: a minus is the largest (the newest, Z) first; empty senders and amounts come last. */
export type SearchOrder = '-date' | 'date' | '-title' | 'title' | '-sender' | 'sender' | '-amount' | 'amount'
/** A numbered page (`page` from 1) in an order, instead of the cursor. */
export type SearchPage = SearchFilters & { sort?: SearchOrder; page?: number }
export type NameCount = { name: string; count: number }
/** How the documents spread, for the start of the archive. A kind's id as `kind_id` finds its namesakes too. */
export type SearchOverview = {
  total: number
  senders: NameCount[]
  kinds: { kind: DocumentKind; count: number }[]
  years: { year: number; count: number }[]
  tags: NameCount[]
}

export const searchApi = {
  find: (q: string, filters: SearchPage = {}, signal?: AbortSignal) => api<SearchResult>('/api/v1/search', { query: { q, ...filters }, signal }),
  overview: (filters: Pick<SearchFilters, 'vault_id' | 'status' | 'via_share' | 'deadline'> = {}, signal?: AbortSignal) =>
    api<SearchOverview>('/api/v1/search/overview', { query: filters, signal }),
  /** The sums of everything the search finds (asked for after the page: it takes its own time). */
  sum: (q: string, filters: SearchFilters = {}, signal?: AbortSignal) => api<SearchSum>('/api/v1/search/sum', { query: { q, ...filters }, signal }),
  text: (document: number, version: number) => api<VersionText>(`/api/v1/documents/${document}/versions/${version}/text`),
  /** Every date written in the text, to choose the date of the document from. */
  dates: (document: number, version: number) => api<FoundDates>(`/api/v1/documents/${document}/versions/${version}/dates`),
}

// ---- The archive's table: many at once, saved searches (A1) ---------------------------------------------------------

/** What the whole result of a search holds (not one page): the documents, the sum per currency in cents (nothing
 * converted), and how many have no amount. */
export type SearchSum = { total: number; sums: { currency: string; cents: number }[]; without: number }

export type BulkAction = 'add_tag' | 'remove_tag' | 'kind' | 'move' | 'trash' | 'link'
export type BulkChange = { ids: number[]; action: BulkAction; tag?: string; kind_id?: number; vault_id?: number }
/** `forbidden` (no right, or no such document), `in_trash`, `kind_elsewhere`, `unchanged`, or the code of a single change. */
export type BulkResult = { changed: number[]; skipped: { id: number; reason: string }[]; reasons: Record<string, number> }

export const bulkApi = {
  change: (change: BulkChange) => api<BulkResult>('/api/v1/documents/bulk', { method: 'POST', body: change }),
}

export type SavedSearch = {
  id: number
  name: string
  /** The known parts of the archive's address, sorted. */
  query: string
  position: number
  count: number | null
  /** `no_access`: the vault of its filter is not one the person sees; `failed`: the search could not answer now. */
  state: 'ok' | 'no_access' | 'failed'
  /** It has the filter "Frist", which the person switched off. */
  deadlines_off: boolean
}

export const savedApi = {
  list: () => api<SavedSearch[]>('/api/v1/saved-searches'),
  create: (name: string, query: string) => api<SavedSearch>('/api/v1/saved-searches', { method: 'POST', body: { name, query } }),
  rename: (id: number, name: string) => api<SavedSearch>(`/api/v1/saved-searches/${id}`, { method: 'PATCH', body: { name } }),
  up: (id: number) => api<SavedSearch[]>(`/api/v1/saved-searches/${id}/up`, { method: 'POST' }),
  down: (id: number) => api<SavedSearch[]>(`/api/v1/saved-searches/${id}/down`, { method: 'POST' }),
  remove: (id: number) => api<void>(`/api/v1/saved-searches/${id}`, { method: 'DELETE' }),
}

// ---- Paperless import (Server › Import; the operator) ---------------------------------------------------------------

export type PaperlessRunState = 'idle' | 'queued' | 'running' | 'paused' | 'done' | 'failed'
export type PaperlessRun = {
  state: PaperlessRunState
  /** The documents in Paperless, and how many of them are here (from this run and the ones before). */
  total: number
  done: number
  /** Taken and skipped in this run, with the reasons of the skipped ones. */
  taken: number
  skipped: number
  reasons: Record<string, number>
  error: string
  stop: boolean
  started_at: string | null
  finished_at: string | null
}
/** Each into the own vault of its person, all into one vault, or a vault for each storage path of Paperless. */
export type PaperlessWhere = 'owner' | 'vault' | 'storage'
export type PaperlessSettings = { url: string; token_set: boolean; private: boolean; where: PaperlessWhere; vault_id: number | null; sort?: PaperlessSort; run: PaperlessRun }
/** The documents of the import that were skipped: their number in Paperless and the reason (a code), nothing else. */
export type PaperlessSkipped = { items: { paperless_id: number; reason: string }[]; total: number; more: number }
export type PaperlessChange = Partial<{ url: string; token: string; private: boolean }>
export type PaperlessOwner = { paperless_id: number | null; name: string; documents: number; user_id: number; matched: boolean }
export type PaperlessCheck = {
  version: string
  api_version: number
  documents: number
  tags: number
  correspondents: number
  document_types: number
  custom_fields: number
  new_kinds: string[]
  owners: PaperlessOwner[]
  users_hidden: boolean
  already: number
  /** Documents Paperless still has in its inbox. */
  inbox_documents?: number
  /** The storage paths in use, and whether a shared vault of that name is here already (it is taken, not made). */
  storage_paths?: { name: string; documents: number; exists: boolean }[]
  /** Documents without a storage path: with a vault for each path they go into the own vaults of their people. */
  without_storage_path?: number
  people: Person[]
  vaults: { id: number; name: string; own: boolean }[]
}
/** As in Paperless (its inbox into the inbox, the rest filed), or everything into the inbox. */
export type PaperlessSort = 'paperless' | 'inbox'
export type PaperlessStart = { where: PaperlessWhere; vault_id?: number | null; sort?: PaperlessSort; people: { paperless_id: number | null; user_id: number }[] }

export const paperlessApi = {
  read: () => api<PaperlessSettings>('/api/v1/settings/paperless'),
  save: (change: PaperlessChange) => api<PaperlessSettings>('/api/v1/settings/paperless', { method: 'PUT', body: change }),
  forget: () => api<PaperlessSettings>('/api/v1/settings/paperless', { method: 'DELETE' }),
  check: () => api<PaperlessCheck>('/api/v1/settings/paperless/check', { method: 'POST' }),
  start: (plan: PaperlessStart) => api<PaperlessSettings>('/api/v1/settings/paperless/start', { method: 'POST', body: plan }),
  /** Goes on with what was chosen at the last start. */
  resume: () => api<PaperlessSettings>('/api/v1/settings/paperless/start', { method: 'POST', body: { resume: true } }),
  stop: () => api<PaperlessSettings>('/api/v1/settings/paperless/stop', { method: 'POST' }),
  skipped: () => api<PaperlessSkipped>('/api/v1/settings/paperless/skipped'),
}

// ---- Exports for the tax adviser ---------------------------------------------------------------------------------------

/** The filters of the archive an export starts from: the search and the filters of `GET /search`. */
export type ExportFilters = {
  q?: string
  vault_id?: number
  kind_id?: number
  owner_id?: number
  sender?: string
  tag?: string
  date_from?: string
  date_to?: string
  status?: 'inbox' | 'filed'
}
export type ExportContent = { pdf: boolean; original: boolean; csv: boolean; xml: boolean }
export type ExportLinkInfo = {
  id: number
  recipient: string
  until: string
  opened_count: number
  last_opened_at: string | null
  created_at: string
  revoked_at: string | null
  status: 'active' | 'expired' | 'revoked' | 'off' | 'ended'
}
export type ExportInfo = {
  id: number
  state: 'queued' | 'packing' | 'ready' | 'failed'
  documents: number
  size: number
  /** The sum of the amounts, in cents. */
  total: number
  error: string
  date_from: string | null
  date_to: string | null
  vault_ids: number[]
  content: ExportContent
  created_at: string
  finished_at: string | null
  expires_at: string
  links: ExportLinkInfo[]
}
export type ExportMade = ExportInfo & { link: (ExportLinkInfo & { token: string; url: string }) | null }
export type ExportPreview = { documents: number; total: number; totals: Record<string, number>; size: number; sample: string[]; too_many: boolean; max_documents: number; max_bytes: number }
export type ExportRequest = Omit<ExportFilters, 'vault_id'> & { vault_ids: number[]; content: ExportContent; link?: { recipient: string; days: number }; related?: boolean }
export type PublicExport = { shared_by: string; recipient: string; state: 'packing' | 'ready'; documents: number; size: number; until: string; date_from: string | null; date_to: string | null }

export const exportsApi = {
  preview: (request: ExportRequest, signal?: AbortSignal) =>
    api<ExportPreview>('/api/v1/exports/preview', {
      query: {
        vault_ids: request.vault_ids.map(String),
        date_from: request.date_from || undefined,
        date_to: request.date_to || undefined,
        q: request.q || undefined,
        kind_id: request.kind_id,
        owner_id: request.owner_id,
        sender: request.sender,
        tag: request.tag,
        status: request.status,
        pdf: request.content.pdf,
        original: request.content.original,
        csv: request.content.csv,
        xml: request.content.xml,
        related: request.related || undefined,
      },
      signal,
    }),
  create: (request: ExportRequest) => api<ExportMade>('/api/v1/exports', { method: 'POST', body: request }),
  list: () => api<ExportInfo[]>('/api/v1/exports'),
  remove: (id: number) => api<void>(`/api/v1/exports/${id}`, { method: 'DELETE' }),
  fileUrl: (id: number) => `/api/v1/exports/${id}/file`,
  makeLink: (id: number, recipient: string, days: number) =>
    api<ExportLinkInfo & { token: string; url: string }>(`/api/v1/exports/${id}/links`, { method: 'POST', body: { recipient, days } }),
  address: (id: number, link: number) => api<{ url: string }>(`/api/v1/exports/${id}/links/${link}/address`, { method: 'POST' }),
  revokeLink: (id: number, link: number) => api<void>(`/api/v1/exports/${id}/links/${link}`, { method: 'DELETE' }),
  /** What somebody without an account sees behind a link to an export; no sign-in. */
  open: (token: string) => api<PublicExport>(`/api/v1/x/${encodeURIComponent(token)}`),
  publicFileUrl: (token: string) => `/api/v1/x/${encodeURIComponent(token)}/file`,
}

// ---- One document: fields, notes, history, versions; the catalog --------------------------------------------

export type DateKind = 'due' | 'contract_end' | 'warranty_end' | 'keep_until' | 'follow_up'
/** What `PATCH /documents/{id}` takes: only the fields sent change. `sender` is a name (made when new; empty takes it
 * away), `amount` in cents, `tags` and `dates` replace the whole list. */
export type DocumentPatch = Partial<{
  title: string
  sender: string | null
  kind_id: number | null
  date: string | null
  amount: number | null
  /** The reference (#13); empty or `null` clears it. */
  reference: string | null
  status: 'inbox' | 'filed'
  tags: string[]
  dates: DateIn[]
  /** Only the terms named, and of them only what is sent (a left-out `date` keeps the day). Not with `dates`. */
  set_dates: DateSet[]
  remove_dates: DateKind[]
}>
/** A notice period of a contract. */
export type Notice = { n: number; unit: 'weeks' | 'months' }
/** A date as `PATCH` takes it: a contract may carry its notice period and renewal (left out: they stay, `null`: gone). */
export type DateIn = { kind: DateKind; date: string; notice?: Notice | null; renew_months?: number | null; manual?: boolean; note?: string | null }
/** One term of `set_dates`: the kind and what changes of it. For `keep_until`, `manual: false` works it out from the kind
 * again, `manual: true` without a `date` sets the day it has by hand. `note` only for `follow_up` (its sentence). */
export type DateSet = { kind: DateKind; date?: string; notice?: Notice | null; renew_months?: number | null; manual?: boolean; note?: string | null }
/** A date of a document as the server has it: with a contract's terms, the last day to cancel worked out from them,
 * who marked it done and when, and the person's own "later". */
export type DocumentDate = {
  kind: string
  date: string
  /** Only on `keep_until`: set by a person (otherwise worked out from the kind's keeping time). */
  manual?: boolean
  notice?: Notice | null
  renew_months?: number | null
  last_to_cancel?: string | null
  done?: { at: string; by: Person | null } | null
  renewed_from?: string | null
  snoozed_until?: string | null
  /** Only on `follow_up`: the sentence of what to do (empty when there is none). */
  note?: string
}

// ---- Deadlines (F1) ---------------------------------------------------------------------------------------------------

export type DeadlineKind = 'due' | 'contract_end' | 'warranty_end' | 'follow_up'
export type DeadlineWhat = 'pay' | 'cancel' | 'ends' | 'warranty' | 'follow_up'
export type Deadline = {
  document_id: number
  title: string
  status: 'inbox' | 'filed'
  vault_id: number
  via_share: boolean
  sender: string | null
  amount: number | null
  currency: string
  kind: DeadlineKind
  what: DeadlineWhat
  /** The day to act by and how far it is from today (below 0: overdue). */
  date: string
  days: number
  end: string
  notice: Notice | null
  renew_months: number | null
  renews_to: string | null
  missed: string | null
  done: { at: string; by: Person | null } | null
  snoozed_until: string | null
  /** Only for a follow-up: its sentence (empty when there is none). */
  note?: string | null
}
export type DeadlineSection = { total: number; items: Deadline[] }
export type Deadlines = {
  today: string
  soon_days: number
  overdue: DeadlineSection
  soon: DeadlineSection
  later: DeadlineSection
  done: DeadlineSection | null
  counts: Record<string, number>
  shared: number
}
export type DeadlineQuery = { vault_id?: number; shared?: boolean; what?: 'pay' | 'cancel' | 'warranty' | 'follow_up'; done?: boolean; limit?: number }

export const deadlinesApi = {
  list: (query: DeadlineQuery = {}) => api<Deadlines>('/api/v1/deadlines', { query: query as Record<string, string | number | boolean | undefined> }),
  /** Paid, cancelled, claimed: for everybody. */
  done: (id: number, kind: DeadlineKind) => api<DocumentInfo>(`/api/v1/documents/${id}/dates/${kind}/done`, { method: 'POST' }),
  reopen: (id: number, kind: DeadlineKind) => api<DocumentInfo>(`/api/v1/documents/${id}/dates/${kind}/done`, { method: 'DELETE' }),
  /** Later, only for oneself: 1, 3 or 7 days. */
  snooze: (id: number, kind: DeadlineKind, days: 1 | 3 | 7) => api<{ until: string }>(`/api/v1/documents/${id}/dates/${kind}/snooze`, { method: 'PUT', body: { days } }),
  unsnooze: (id: number, kind: DeadlineKind) => api<void>(`/api/v1/documents/${id}/dates/${kind}/snooze`, { method: 'DELETE' }),
}
export type DocumentNote = { id: number; author: Person | null; text: string; created_at: string; updated_at: string | null; mine: boolean }
/** `by_link` is empty for who may not share the document; `via_link` still says it was done through a link (N2b). */
/** `mcp`: the name of the key of the AI program that made the change (MCP decision 15), empty for a change by hand. */
export type DocumentEvent = { id: number; at: string; action: string; by: Person | null; by_link: string; detail: Record<string, unknown> | null; via_link?: boolean; mcp?: string }
export type DocumentVersion = {
  n: number
  current: boolean
  pages: number
  size: number
  sha256: string
  created_at: string
  created_by: Person | null
  note: string
  kind: string
  has_archive: boolean
  has_pages: boolean
  /** Where the original lies, from the folder for documents on: vault, year, sender, file. */
  path?: string
  /** How it came about (the page tools): `pages`, `merged`, `split`, `restored` (from `from_n`), `uploaded`; empty for
   * the file the document came with. */
  origin?: string
  from_n?: number | null
  /** `processing` while an uploaded version is read, `failed` (`error` says why) when it could not be. */
  state?: 'ready' | 'processing' | 'failed'
  error?: string
  /** The original of this version is an encrypted PDF (see `DocumentInfo.original_protected`). */
  original_protected?: ProtectedOriginal
}
/** A sender or a tag: one name, and its rows in the vaults the person reaches. */
export type NameGroup = { name: string; items: { id: number; vault_id: number }[] }

/** How long a deleted document stays in the trash (the server's ``services/documents.TRASH_DAYS``). */
export const TRASH_DAYS = 30

const doc = (id: number) => `/api/v1/documents/${id}`

export const documentApi = {
  patch: (id: number, change: DocumentPatch) => api<DocumentInfo>(doc(id), { method: 'PATCH', body: change }),
  move: (id: number, vaultId: number) => api<DocumentInfo>(`${doc(id)}/move`, { method: 'POST', body: { vault_id: vaultId } }),
  trash: (id: number) => api<DocumentInfo>(doc(id), { method: 'DELETE' }),
  restore: (id: number) => api<DocumentInfo>(`${doc(id)}/restore`, { method: 'POST' }),
  /** Deletes a document in the trash for good. */
  purge: (id: number) => api<void>(`${doc(id)}/purge`, { method: 'POST' }),
  notes: (id: number) => api<DocumentNote[]>(`${doc(id)}/notes`),
  addNote: (id: number, text: string) => api<DocumentNote>(`${doc(id)}/notes`, { method: 'POST', body: { text } }),
  editNote: (id: number, note: number, text: string) => api<DocumentNote>(`${doc(id)}/notes/${note}`, { method: 'PUT', body: { text } }),
  deleteNote: (id: number, note: number) => api<void>(`${doc(id)}/notes/${note}`, { method: 'DELETE' }),
  events: (id: number) => api<DocumentEvent[]>(`${doc(id)}/events`),
  versions: (id: number) => api<DocumentVersion[]>(`${doc(id)}/versions`),
}

// ---- Goes with ("Gehört zu"): documents that go with each other, and what is proposed ---------------------------------

/** A document that goes with another one, as far as the person may see it. */
export type RelatedDocument = {
  id: number
  title: string
  kind: DocumentKind | null
  sender: { id: number; name: string } | null
  date: string | null
  status: DocumentInfo['status']
  /** The person may remove the pair (edit on both). */
  can_unlink: boolean
  linked_at: string | null
  /** The person may share it by a link of its own (N2: it may come along with a link of the other document). */
  can_share?: boolean
}
/** A document proposed to go with another: both carry the same number of the kind `via`. */
export type RelatedSuggestion = Omit<RelatedDocument, 'can_unlink' | 'linked_at'> & { via: 'invoice' | 'order' | 'delivery' }

export const relatedApi = {
  list: (id: number) => api<RelatedDocument[]>(`${doc(id)}/related`),
  /** Edit on both; setting a pair twice is no error. Answers what goes with `id` now. */
  link: (id: number, other: number) => api<RelatedDocument[]>(`${doc(id)}/related/${other}`, { method: 'PUT' }),
  unlink: (id: number, other: number) => api<RelatedDocument[]>(`${doc(id)}/related/${other}`, { method: 'DELETE' }),
  suggestions: (id: number) => api<RelatedSuggestion[]>(`${doc(id)}/related/suggestions`),
  /** "Passt nicht": the pair is not proposed again. Answers the proposals left. */
  dismiss: (id: number, other: number) => api<RelatedSuggestion[]>(`${doc(id)}/related/${other}/dismiss`, { method: 'POST' }),
}

/** Addresses of the files and pictures of a version (each version has its own: a cache never shows an old one). */
export const fileUrls = {
  file: (id: number, version: number) => `${doc(id)}/versions/${version}/file`,
  archive: (id: number, version: number) => `${doc(id)}/versions/${version}/archive`,
  preview: (id: number, version: number) => `${doc(id)}/versions/${version}/preview`,
  page: (id: number, version: number, page: number, size: 'small' | 'large' = 'small') => `${doc(id)}/versions/${version}/pages/${page}?size=${size}`,
}

export const catalogApi = {
  senders: (vaultId?: number) => api<NameGroup[]>('/api/v1/senders', { query: { vault_id: vaultId } }),
  tags: (vaultId?: number) => api<NameGroup[]>('/api/v1/tags', { query: { vault_id: vaultId } }),
  /** The kinds to choose from: of the whole server and of the person's vaults; with a vault, the choice for its documents. */
  kinds: (vaultId?: number) => api<DocumentKind[]>('/api/v1/kinds', { query: { vault_id: vaultId } }),
  /** A kind for a vault (`edit` there). A name the vault can already choose answers with that kind. */
  createKind: (name: string, vaultId: number, hue: number) => api<DocumentKind>('/api/v1/kinds', { method: 'POST', body: { name, hue, vault_id: vaultId } }),
  /** Deletes a kind of a vault. While documents use it, anybody but a manager of the vault gets `409 in_use` with `documents`; `force` goes on. */
  removeKind: (id: number, force = false) => api<void>(`/api/v1/kinds/${id}`, { method: 'DELETE', query: force ? { force: true } : {} }),
  renameSender: (id: number, name: string) => api<{ id: number; name: string }>(`/api/v1/senders/${id}`, { method: 'PATCH', body: { name } }),
  /** While documents use the sender, anybody but a manager of the vault gets `409 in_use` with `documents`; `force` goes on. */
  deleteSender: (id: number, force = false) => api<void>(`/api/v1/senders/${id}`, { method: 'DELETE', query: force ? { force: true } : {} }),
  renameTag: (id: number, name: string) => api<{ id: number; name: string }>(`/api/v1/tags/${id}`, { method: 'PATCH', body: { name } }),
  deleteTag: (id: number) => api<void>(`/api/v1/tags/${id}`, { method: 'DELETE' }),
  renameKind: (id: number, name: string) => api<DocumentKind>(`/api/v1/kinds/${id}`, { method: 'PATCH', body: { name } }),
  /** The vault's note on a sender (K1): at most 500 characters, line breaks allowed; empty takes it away. `edit` there. */
  setMemo: (id: number, memo: string) => api<{ id: number; name: string; vault_id: number; memo: string }>(`/api/v1/senders/${id}/memo`, { method: 'PUT', body: { memo } }),
}

// ---- Small helpers (K1): the transfer code, pinned documents -------------------------------------------------------

/** What a transfer for a document can take, each part with where it comes from. */
export type TransferInfo = {
  /** At least one IBAN, an amount above 0, the euro, a recipient, no credit note. */
  ready: boolean
  missing: string[]
  recipient: string
  recipient_origin: 'einvoice' | 'sender' | null
  ibans: { iban: string; origin: 'einvoice' | 'text' }[]
  /** In cents. */
  amount: number | null
  amount_origin: 'einvoice' | 'document' | null
  currency: string
  purpose: string
  purpose_origin: 'einvoice' | 'text' | null
  purpose_max: number
}
/** The most a note on a sender holds (the server's ``catalog.MEMO_MAX``). */
export const MEMO_MAX = 500
/** The most documents a person pins (the server's ``pins.MAX``). */
export const PINS_MAX = 20

export const transferApi = {
  info: (id: number) => api<TransferInfo>(`${doc(id)}/transfer`),
  /** The EPC QR code as SVG text. The IBAN must be one of `info().ibans`; nothing is stored. */
  code: async (id: number, iban: string, amount: number, purpose: string, signal?: AbortSignal) => {
    const svg = await api<Blob>(`${doc(id)}/transfer/code`, { method: 'POST', body: { iban, amount, purpose }, blob: true, signal })
    return svg.text()
  },
}

export const pinsApi = {
  /** The person's pinned documents they may see now, the one pinned last first. */
  list: (limit?: number) => api<{ items: DocumentInfo[]; max: number }>('/api/v1/pins', { query: { limit } }),
  /** Reading is enough; a 21st answers `409 too_many_pins`. */
  pin: (id: number) => api<{ pinned: boolean; count: number; max: number }>(`${doc(id)}/pin`, { method: 'PUT' }),
  unpin: (id: number) => api<void>(`${doc(id)}/pin`, { method: 'DELETE' }),
}

// ---- A task in nextasks from a document (Bauplan V19, over a connection made by a click; a draft) -------------------

export type NextasksList = { id: string; name: string; space_name: string }
export type NextasksTask = { task_id: string; title: string; link: string | null; created: boolean }

export const nextasksApi = {
  /** Whether the button stands: a connection with nextasks holds and may make tasks. */
  state: () => api<{ usable?: boolean }>('/api/v1/nextasks'),
  /** The lists in nextasks and the one this account used last. */
  lists: () => api<{ lists: NextasksList[]; last_list_id: string | null }>('/api/v1/nextasks/lists'),
  /** The task of the document (`created: false`: the one made before, wherever it lies now). */
  make: (id: number, listId: string) => api<NextasksTask>(`${doc(id)}/nextasks`, { method: 'POST', body: { list_id: listId } }),
}

// ---- Order: what the senders, tags and kinds are used for ------------------------------------------------------------

export type OrderWhat = 'senders' | 'tags' | 'kinds'
export type OrderEntry = {
  id: number
  name: string
  /** Empty for a kind of the whole server. */
  vault_id: number | null
  /** The caller's right in that vault; empty for a kind of the server. */
  right: VaultRight | null
  /** Not in the trash. */
  documents: number
  in_trash: number
  /** Rename, merge and delete: `manage` in the vault, or the operator for a kind of the server. */
  can_change: boolean
  /** Only kinds. */
  key?: string
  hue?: number
  position?: number
  /** Only kinds: how many years their documents are kept (empty: not set), and whether only for newly filed ones. */
  keep_years?: number | null
  keep_new_only?: boolean
  /** Only kinds: expired documents go to the trash by themselves, once a day. */
  auto_trash?: boolean
  /** Only senders (K1): the vault's note, and whether the person may change it (`edit` in the vault). */
  memo?: string
  can_edit_memo?: boolean
}
export type OrderPage = { items: OrderEntry[]; total: number }
export type OrderQuery = { vault_id?: number; q?: string; order?: 'name' | 'documents'; limit?: number; offset?: number }

export const orderApi = {
  list: (what: OrderWhat, query: OrderQuery = {}) => api<OrderPage>(`/api/v1/order/${what}`, { query }),
  /** All documents of the entry go to `into` (the same vault), and the entry is deleted. `manage` there. */
  merge: (what: OrderWhat, id: number, into: number) => api<unknown>(`/api/v1/${what}/${id}/merge`, { method: 'POST', body: { into } }),
}

// ---- Sorting in: rules and e-invoices ----------------------------------------------------------------------------

export type RuleCondition =
  | { field: 'sender'; op: 'is' | 'contains'; values: string[] }
  | { field: 'text'; op: 'contains'; values: string[] }
  | { field: 'kind'; op: 'is'; value: number }
  | { field: 'source'; op: 'is'; value: string }
  | { field: 'amount'; op: 'over' | 'under'; value: number }
  | { field: 'reference'; op: 'is' | 'contains'; values: string[] }
  | { field: 'reference'; op: 'empty' }
export type RuleAction = { field: 'vault' | 'kind'; value: number } | { field: 'tag' | 'sender' | 'title' | 'reference'; value: string }
export type Rule = {
  id: number
  /** Empty for a rule of the whole server (the operator's). */
  vault_id: number | null
  position: number
  on: boolean
  hits: number
  last_hit_at: string | null
  when: RuleCondition[]
  then: RuleAction[]
  created_at: string
}
export type RuleDraft = { when: RuleCondition[]; then: RuleAction[]; on?: boolean }
export type RuleChange = Partial<RuleDraft> & { position?: number }

/** The rules of the vaults the person manages, and the operator's rules for the whole server (`server`). */
export const rulesApi = {
  list: () => api<Rule[]>('/api/v1/rules'),
  create: (vaultId: number, rule: RuleDraft) => api<Rule>('/api/v1/rules', { method: 'POST', body: { vault_id: vaultId, ...rule } }),
  change: (id: number, change: RuleChange) => api<Rule>(`/api/v1/rules/${id}`, { method: 'PATCH', body: change }),
  remove: (id: number) => api<void>(`/api/v1/rules/${id}`, { method: 'DELETE' }),
  serverList: () => api<Rule[]>('/api/v1/settings/rules'),
  serverCreate: (rule: RuleDraft) => api<Rule>('/api/v1/settings/rules', { method: 'POST', body: rule }),
  serverChange: (id: number, change: RuleChange) => api<Rule>(`/api/v1/settings/rules/${id}`, { method: 'PATCH', body: change }),
  serverRemove: (id: number) => api<void>(`/api/v1/settings/rules/${id}`, { method: 'DELETE' }),
  /** "Als Regel merken": documents of this sender get what was chosen for this one. */
  remember: (documentId: number, chosen: { kind_id?: number; vault_id?: number; tags?: string[] }) =>
    api<Rule>(`/api/v1/documents/${documentId}/rule`, { method: 'POST', body: chosen }),
}

export type EInvoiceLine = { text: string; quantity: string; unit: string; price: number | null; total: number | null }
export type EInvoice = {
  version: number
  /** The original of that version is the XML itself (an XRechnung); nexpaper set the readable page from it. */
  xml_only: boolean
  format: string
  number: string
  issued: string | null
  due: string | null
  seller: string
  seller_vat: string
  buyer: string
  buyer_ref: string
  iban: string
  currency: string
  net: number | null
  tax: number | null
  gross: number | null
  payable: number | null
  credit_note: boolean
  lines: EInvoiceLine[]
}

export const einvoiceApi = {
  read: (documentId: number) => api<EInvoice>(`/api/v1/documents/${documentId}/einvoice`),
  /** The XML of the e-invoice of a version: what came, or what was taken out of the PDF. */
  xmlUrl: (documentId: number, version: number) => `/api/v1/documents/${documentId}/versions/${version}/einvoice`,
}

/** The kinds of document, the operator's list (Server › Filing). */
export const kindsApi = {
  list: () => api<DocumentKind[]>('/api/v1/kinds'),
  create: (name: string, hue: number) => api<DocumentKind>('/api/v1/kinds', { method: 'POST', body: { name, hue } }),
  remove: (id: number) => api<void>(`/api/v1/kinds/${id}`, { method: 'DELETE' }),
}

// Reminders (F2): how the own account is reminded of deadlines.
export type ReminderRhythm = 'single' | 'weekly' | 'both'
export type ReminderLead = { due: number; cancel: number; warranty: number }
export type ReminderVault = { id: number; name: string; icon: string; personal: boolean; personal_of_other: boolean }
export type Reminders = {
  /** Deadlines are on for the person; off, nothing is reminded and no weekly mail comes. */
  deadlines: boolean
  rhythm: ReminderRhythm
  push: boolean
  mail: boolean
  lead: ReminderLead
  same_day: boolean
  muted: number[]
  muted_shared: boolean
  /** The mail "X shared a vault with you" (module teilen 0.1.3): on until the person switches it off. */
  share_mail: boolean
  options: { due: number[]; cancel: number[]; warranty: number[] }
  hour: number
  time_zone: string
  push_devices: number
  mail_address: string
  mail_problem: 'no_server' | 'no_address' | 'unconfirmed' | null
  vaults: (ReminderVault & { muted: boolean; others: number })[]
  read_only: ReminderVault[]
  shared: number
  may_go: number
  /** Documents nexpaper put in the trash by itself in the last seven days. */
  trashed: number
}
export type RemindersChange = Partial<Pick<Reminders, 'rhythm' | 'push' | 'mail' | 'same_day' | 'muted' | 'muted_shared' | 'share_mail'>> & { lead?: Partial<ReminderLead> }
export type ReminderTest = { push: PushResult; mail: boolean; by_push: boolean; by_mail: boolean }

export const remindersApi = {
  get: () => api<Reminders>('/api/v1/me/reminders'),
  save: (change: RemindersChange) => api<Reminders>('/api/v1/me/reminders', { method: 'PUT', body: change }),
  test: () => api<ReminderTest>('/api/v1/me/reminders/test', { method: 'POST' }),
}

// ---- Keeping documents (F3): the keeping time of a kind, what may go ---------------------------------------------------

export type KeepPreview = { documents: number; by_hand: number; expired: number }
export type KeepSet = { kind: DocumentKind; changed: number; queued: boolean }
export type MayGoPage = {
  items: DocumentInfo[]
  total: number
  /** Documents nexpaper put in the trash by itself in the last 30 days and that are still there (vaults where the person may change things). */
  auto_trashed?: number
}
/** What merging a kind into another does to the nightly task: whether the target has the switch, and how many of the
 * documents the person sees would be over their keeping time under it. */
export type MergeEffect = { auto_trash: boolean; expired: number }
/** The switch "expired documents into the trash by themselves" of a kind, and how many the person sees that would go now. */
export type AutoTrash = { kind: DocumentKind; due: number }
export type TrashResult = { trashed: number[]; failed: { id: number; code: string }[] }

export const keepingApi = {
  /** What setting `years` (null: taking the time away) for the documents of the kind already there would do (only
   * documents the person sees). */
  preview: (kindId: number, years: number | null) => api<KeepPreview>(`/api/v1/kinds/${kindId}/keeping/preview`, { method: 'POST', body: { years } }),
  /** Sets the keeping time (`null` takes it away). `existing`: also for the documents already there. */
  set: (kindId: number, years: number | null, existing: boolean) => api<KeepSet>(`/api/v1/kinds/${kindId}/keeping`, { method: 'PUT', body: { years, existing } }),
  /** Whether expired documents of the kind go to the trash by themselves, and how many would go now. */
  autoTrash: (kindId: number) => api<AutoTrash>(`/api/v1/kinds/${kindId}/auto-trash/preview`, { method: 'POST' }),
  setAutoTrash: (kindId: number, enabled: boolean) => api<AutoTrash>(`/api/v1/kinds/${kindId}/auto-trash`, { method: 'PUT', body: { enabled } }),
  /** Filed documents whose keeping time is over, in the vaults where the person may change things. */
  mayGo: (query: { vault_id?: number; limit?: number; offset?: number } = {}) => api<MayGoPage>('/api/v1/keeping', { query }),
  /** What merging the kind into another would do to the switch of the target (the question before the merge). */
  mergeEffect: (kindId: number, into: number) => api<MergeEffect>(`/api/v1/kinds/${kindId}/merge/preview`, { method: 'POST', body: { into } }),
  /** Many documents into the trash, each checked on its own. */
  trashMany: (ids: number[]) => api<TrashResult>('/api/v1/documents/trash', { method: 'POST', body: { ids } }),
}

// ---- Protected PDFs (P1): opening one with its password, and the own kept passwords --------------------------------

export type ProtectedOriginal = '' | 'password' | 'restricted'
/** A kept PDF password: never the password itself, only its name and when. */
export type PdfPassword = {
  id: number
  name: string
  created_at: string
  /** When it last opened a PDF; null until it did. */
  last_matched_at: string | null
  /** False when the server's secret changed since: it cannot be used any more. */
  readable: boolean
}
export type Unlocked = { document: DocumentInfo; kept: '' | 'kept' | 'known' }

export const pdfPasswordApi = {
  /** Opens the protected PDF of a document with its password; with `remember` (and a name) the password is kept. */
  unlock: (documentId: number, password: string, remember = false, name?: string) =>
    api<Unlocked>(`/api/v1/documents/${documentId}/unlock`, { method: 'POST', body: remember ? { password, remember, name } : { password } }),
  list: () => api<PdfPassword[]>('/api/v1/pdf-passwords'),
  rename: (id: number, name: string) => api<PdfPassword>(`/api/v1/pdf-passwords/${id}`, { method: 'PATCH', body: { name } }),
  remove: (id: number) => api<void>(`/api/v1/pdf-passwords/${id}`, { method: 'DELETE' }),
}

// ---- Upload requests (U1): files from somebody without an account into the own inbox ----------------------------------

export type RequestRules = { allowed: boolean; public_url_set: boolean; max_days: number; max_files: number; default_files: number; max_open: number }
export type UploadRequestStatus = 'active' | 'expired' | 'used' | 'off' | 'ended'
export type UploadRequestInfo = { id: number; name: string; until: string; max_files: number; received: number; last_used_at: string | null; created_at: string; status: UploadRequestStatus }
export type UploadRequestMade = UploadRequestInfo & { url: string }
export type RequestsOverview = { open_requests: number; people: number }
/** What the page behind a request shows to somebody without an account. */
export type PublicRequest = { requested_by: string; name: string; until: string; remaining: number; max_mb: number }

export const uploadRequestsApi = {
  rules: () => api<RequestRules>('/api/v1/upload-requests/rules'),
  mine: () => api<UploadRequestInfo[]>('/api/v1/upload-requests'),
  make: (name: string, days: number, max_files: number) => api<UploadRequestMade>('/api/v1/upload-requests', { method: 'POST', body: { name, days, max_files } }),
  /** The address again, to copy (the person who made it, while it works). */
  address: (id: number) => api<{ url: string }>(`/api/v1/upload-requests/${id}/address`, { method: 'POST' }),
  revoke: (id: number) => api<void>(`/api/v1/upload-requests/${id}`, { method: 'DELETE' }),
  /** For the operator: how many take files and of how many people. */
  overview: () => api<RequestsOverview>('/api/v1/upload-requests/overview'),
  /** The page behind the address; no sign-in. */
  open: (token: string) => api<PublicRequest>(`/api/v1/u/${encodeURIComponent(token)}`),
  /** One file through the address; no sign-in. */
  send: (token: string, file: File) => {
    const form = new FormData()
    form.append('file', file, file.name)
    return api<{ status: string; remaining: number }>(`/api/v1/u/${encodeURIComponent(token)}/files`, { method: 'POST', form })
  },
}
