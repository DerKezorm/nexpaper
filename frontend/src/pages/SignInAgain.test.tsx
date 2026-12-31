/**
 * An account without a password whose change needs a fresh sign-in (`sign_in_again`): the sentence comes with a button
 * per provider the refusal names, which asks for the sign-in again and leads back to this page. In the boxes of
 * Security, in "Manage" of an account and in the question before new push keys; never for another refusal.
 */
import type { Me } from '../api/client'
import { changeLanguage } from '../i18n'
import { Page, Server } from '../test/harness'
import { AccountsTab } from './settings/AccountsTab'
import { PushServerCard } from './settings/PushCards'
import { PasskeysBox, SecondFactor } from './settings/SecurityBoxes'

const me: Me = {
  id: 1, name: 'olga', display_name: 'Olga', role: 'operator', sign_in: 'oidc', has_password: false, email: 'olga@example.com', language: 'de',
  oidc_linked: true, two_factor: true, totp: true, factor_state: 'active', passkeys: 0, passkeys_can_add: true, two_factor_recovery_left: 5, avatar: null,
  version: '0.1.0', whats_new_seen: '0.1.0', session_stage: 'full', email_confirmed: true, email_pending: '',
  profile: { mode: 'light', quick_start: true, view: 'list', default_vault: null, timezone: 'Europe/Berlin', timezone_source: 'browser', ai: true, notify_login: true, deadlines: true },
}
const auth = { status: 'signedIn', me: me as Me | null, setMe: vi.fn(), refresh: vi.fn(async () => undefined), signOut: vi.fn(async () => undefined) }
vi.mock('../state/auth', () => ({ useAuth: () => auth }))

const SENTENCE = 'Melde dich dafür frisch bei deinem'
const REFUSAL = { status: 403, code: 'sign_in_again', values: { minutes: 5, providers: [{ slug: 'sso', label: 'Beispiel' }, { slug: 'entra', label: 'Microsoft' }] } }
const server = new Server()
const page = new Page()
const assign = vi.fn()

const again = () => document.querySelector<HTMLElement>('[data-testid="sign-in-again"]')

/** The two buttons of the dialog on top, and where the second one leads. */
async function leads(at: string): Promise<void> {
  const dialog = page.dialog!
  expect(dialog.querySelectorAll('[role="alert"]').length + dialog.querySelectorAll('[data-tone="danger"]').length).toBeGreaterThan(0)
  expect(dialog.contains(again())).toBe(true)
  expect([...again()!.querySelectorAll('button')].map((button) => button.textContent?.trim())).toEqual(['Mit Beispiel anmelden', 'Mit Microsoft anmelden'])
  expect(assign).not.toHaveBeenCalled()
  await page.click(page.button('Mit Microsoft anmelden', again()!))
  expect(assign.mock.calls).toEqual([[`/api/v1/oidc/entra/start?next=${encodeURIComponent(at)}&fresh=1`]])
}

/** The browser stands on this page. */
function standing(pathname: string, search = ''): void {
  vi.stubGlobal('location', { ...window.location, pathname, search, assign })
}

beforeEach(async () => {
  await changeLanguage('de', false)
  assign.mockClear()
  server.answers = {}
  server.fails = {}
  server.install()
})
afterEach(() => {
  page.close()
  vi.unstubAllGlobals()
})

describe('the way to a fresh sign-in', () => {
  it.each([
    ['totp-remove', 'POST /api/v1/auth/totp/disable'],
    ['recovery-codes-new', 'POST /api/v1/auth/totp/recovery'],
  ])('stands in the dialog of the second factor (%s)', async (open, call) => {
    // What an earlier way back left in the address does not come along; the rest does.
    standing('/settings/security', '?linked=sso&part=codes')
    server.fails[call] = REFUSAL
    await page.show(<SecondFactor me={me} />, '/settings/security')
    await page.click(document.querySelector<HTMLElement>(`[data-testid="${open}"]`))
    expect(again()).toBeNull()
    await page.click(page.dialog!.querySelector<HTMLElement>('button[type="submit"]'))
    expect(server.changes()).toEqual([call])
    expect(page.dialog!.textContent).not.toContain('Passwort')
    await leads('/settings/security?part=codes')
  })

  it('stands in the dialog of a new passkey', async () => {
    standing('/settings/security')
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
    Object.defineProperty(navigator, 'credentials', { value: { create: vi.fn(), get: vi.fn() }, configurable: true })
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {})
    server.answers['GET /api/v1/auth/passkeys'] = []
    server.fails['POST /api/v1/auth/passkeys/begin'] = REFUSAL
    await page.show(<PasskeysBox me={me} />, '/settings/security')
    await page.click(page.button('Passkey hinzufügen'))
    await page.click(page.dialog!.querySelector<HTMLElement>('button[type="submit"]'))
    await leads('/settings/security')
    Object.defineProperty(navigator, 'credentials', { value: undefined, configurable: true })
  })

  it('stands with an operator act on an account, and not with another refusal', async () => {
    standing('/settings/accounts')
    const row = { ...me, locked: false, blocked: false, blocked_at: null, has_password: true, email_duplicate: false, documents: 0, created_at: '2026-10-01T10:00:00Z', last_seen_at: null, ai_allowed: true }
    server.answers = {
      'GET /api/v1/accounts': [{ ...row, self: true }, { ...row, id: 2, name: 'tom', display_name: 'Tom', role: 'member', sign_in: 'password', self: false }],
      'GET /api/v1/invites': [],
      'GET /api/v1/oidc/admin/links': [],
    }
    server.fails['PUT /api/v1/accounts/2/role'] = { status: 409, code: 'last_operator', values: { providers: REFUSAL.values.providers } }
    await page.show(<AccountsTab />, '/settings/accounts')
    await page.click(document.querySelector<HTMLElement>('[data-testid="account-row-tom"] button'))
    await page.click(document.querySelector<HTMLElement>('[data-testid="manage-account.makeOperator"]'))
    const confirm = () => page.dialog!.querySelector<HTMLElement>('button[type="submit"]')
    await page.click(confirm())
    expect(server.changes()).toEqual(['PUT /api/v1/accounts/2/role'])
    expect(again()).toBeNull()
    server.fails['PUT /api/v1/accounts/2/role'] = REFUSAL
    await page.click(confirm())
    expect(page.text).toContain(SENTENCE)
    await leads('/settings/accounts')
  })

  it('stands in the question before new push keys', async () => {
    standing('/settings/server')
    server.answers['GET /api/v1/settings/push'] = { devices: 3, key: 'BEl6…x2Qk', contact: '', contact_used: 'mailto:admin@example.com', known: [], hosts: [] }
    server.fails['POST /api/v1/settings/push/renew'] = REFUSAL
    await page.show(<PushServerCard />, '/settings/server')
    await page.click([...document.querySelectorAll<HTMLElement>('button')].find((button) => /neu|erneuern/i.test(button.textContent ?? '')))
    await page.click(page.dialog!.querySelector<HTMLElement>('button[type="submit"]'))
    expect(page.dialog!.querySelectorAll('[role="alert"]').length).toBe(1)
    expect(page.dialog!.querySelector('[role="alert"]')!.textContent).toContain(SENTENCE)
    await leads('/settings/server')
  })
})
