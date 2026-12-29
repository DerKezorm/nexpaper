/**
 * Sign-in through providers, against a stand-in of the server: the
 * sign-in and invitation pages with a button per provider, the cards under Server › Sign-in from the shared modules
 * (konten's `SignInPage` with oidc's `SignInProviders`: the form in a fixed order, the questions before an issuer or an address changes, the steps of the authentik button with their
 * names and reasons), the row per provider on the account page, and the marks in the account list.
 */
import { Route, Routes } from 'react-router-dom'

import type { Me, OidcProvider } from '../api/client'
import i18n, { changeLanguage } from '../i18n'
import { Page, Server, plain } from '../test/harness'
import { SettingsRoutes } from '../test/settings'
import { InvitePage, LoginPage } from './AuthPages'
import { AccountsTab } from './settings/AccountsTab'
import { SignInArea } from './settings/SignInArea'

const me: Me = {
  id: 1, name: 'jule', display_name: 'Jule', role: 'operator', sign_in: 'password', email: 'jule@example.com', language: 'de',
  email_confirmed: true, email_pending: '', oidc_linked: true, two_factor: true, totp: true, passkeys: 0, two_factor_recovery_left: 8,
  avatar: null, version: '1.0.1', whats_new_seen: '1.0.1', session_stage: 'full', second_factor_required: false, mail: true,
  profile: { mode: 'system', quick_start: true, view: 'list', default_vault: null, timezone: 'Europe/Berlin', timezone_source: 'browser', ai: true, notify_login: true, deadlines: true },
}
const auth = { status: 'signedOut' as string, me: me as Me | null, setMe: vi.fn(), refresh: vi.fn(async () => undefined), signOut: vi.fn(async () => undefined) }
vi.mock('../state/auth', () => ({ useAuth: () => auth, safeNext: (next: string | null) => next ?? '/' }))

const server = new Server()
const page = new Page()

const AUTHENTIK: OidcProvider = {
  id: 3, slug: 'authentik', label: 'authentik', issuer: 'https://auth.example.com/application/o/nexpaper', client_id: 'nexpaper',
  has_secret: true, scopes: 'openid profile email', enabled: true, auto_create: false, trusts_second_factor: true, managed: 'authentik',
  position: 0, redirect_uri: 'https://paper.example.com/api/v1/oidc/authentik/callback', links: 2, editable: true,
}
const ENTRA: OidcProvider = {
  ...AUTHENTIK, id: 4, slug: 'entra', label: 'Microsoft', issuer: 'https://login.microsoftonline.com/common/v2.0', managed: '',
  enabled: false, position: 1, redirect_uri: 'https://paper.example.com/api/v1/oidc/entra/callback', links: 0,
}
const ADDRESS = {
  public_url: 'https://paper.example.com', seen: 'https://paper.example.com', forwarded_proto: '', forwarded_host: '', proxy_ignored: false,
  callback_path: '/api/v1/oidc/authentik/callback', redirect_uri: 'https://paper.example.com/api/v1/oidc/authentik/callback',
  registered_redirect_uri: '', stale: false,
}

beforeEach(async () => {
  await changeLanguage('de', false)
  auth.status = 'signedOut'
  auth.me = me
  server.answers = {
    'GET /api/connect/partners': [],
    'GET /api/v1/connections/mcp/requests?status=waiting': [],
    'GET /api/v1/auth/methods': { password: true, providers: [{ slug: 'authentik', label: 'authentik' }, { slug: 'entra', label: 'Microsoft' }], passkeys: false },
    'GET /api/v1/settings': { public_url: 'https://paper.example.com', password_login: true, two_factor_required: true },
    'GET /api/v1/server/sign-in': signIn(),
    'GET /api/v1/server/readiness': { state: 'ok', open: 0, points: [] },
    'GET /api/v1/oidc/admin/providers': [AUTHENTIK, ENTRA],
    'GET /api/v1/oidc/authentik/address': ADDRESS,
  }
  server.fails = {}
  server.install()
})

afterEach(() => {
  page.close()
  vi.unstubAllGlobals()
})

function links(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('[data-testid="provider-buttons"] button')]
}

/** Where a provider's button sends the browser (a full page load). */
async function target(button: HTMLButtonElement): Promise<string> {
  const assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, assign })
  await page.click(button)
  return String(assign.mock.calls[0]?.[0])
}

/** Server › Sign-in as the app shows it: konten's page with oidc's provider cards (`SignInArea`). */
function Cards() {
  return <SignInArea />
}

/** What `GET /api/v1/server/sign-in` answers (konten 1.1.0 `signin.view` with the public address). */
function signIn(change: Record<string, unknown> = {}) {
  return {
    password_login: true, factor_required: true, passkeys_allowed: true, password_may_go_off: true, factor_may_go_on: true,
    second_factor_off: false, public_url: 'https://paper.example.com', public_url_effective: 'https://paper.example.com', operator_has_password: true,
    ...change,
  }
}

describe('the sign-in page', () => {
  it('has a button per provider below the password, in the order of the list, taking the page along', async () => {
    await page.show(<LoginPage />, '/login?next=%2Foauth%2Fauthorize%3Fx%3D1')
    expect(links().map((link) => link.textContent)).toEqual(['Mit authentik anmelden', 'Mit Microsoft anmelden'])
    expect(await target(links()[0])).toBe('/api/v1/oidc/authentik/start?next=%2Foauth%2Fauthorize%3Fx%3D1')
    const text = page.text
    // "Benutzername oder E-Mail" says "oder" too: the line "oder" is the one after the password.
    const line = text.indexOf('oder', text.indexOf('Passwort'))
    expect(text.indexOf('Passwort')).toBeLessThan(line)
    expect(line).toBeLessThan(text.indexOf('Mit authentik anmelden'))
  })

  it('says a refusal of the provider in a sentence of the module, never the code', async () => {
    await page.show(<LoginPage />, '/login?error=oidc_no_account')
    expect(page.text).toContain('Für dich gibt es hier kein Konto. Bitte um eine Einladung, oder melde dich mit Passwort an und verknüpfe dein Konto in deinen Kontoeinstellungen.')
    expect(page.text).not.toContain('oidc_no_account')
  })

  it("shows only the buttons while the password is off, and the operator's way in below", async () => {
    server.answers['GET /api/v1/auth/methods'] = { password: false, providers: [{ slug: 'authentik', label: 'authentik' }], passkeys: false }
    await page.show(<LoginPage />, '/login')
    expect(document.querySelector('input[type="password"]')).toBeNull()
    expect(links()).toHaveLength(1)
    await page.click(page.button('Als Betreiber mit Passwort anmelden'))
    expect(document.querySelector('input[type="password"]')).not.toBeNull()
  })
})

describe('the invitation page', () => {
  it('offers "Continue with" per provider and takes the invitation along', async () => {
    server.answers['GET /api/v1/invite/key-1'] = { valid: true }
    await page.show(
      <Routes>
        <Route path="/invite/:token" element={<InvitePage />} />
      </Routes>,
      '/invite/key-1',
    )
    expect(links().map((link) => link.textContent)).toEqual(['Weiter mit authentik', 'Weiter mit Microsoft'])
    expect(await target(links()[1])).toBe('/api/v1/oidc/entra/start?invite=key-1')
  })
})

describe('Server › Sign-in', () => {
  beforeEach(() => {
    auth.status = 'signedIn'
  })

  it('has the cards of the modules one below the other, and the list with its marks', async () => {
    await page.show(<Cards />)
    // The plan's order: "Bereit fürs Internet?", "Anmeldung", "Anmeldeanbieter", "authentik in einem Schritt"; each
    // title once (the page's own heading is the frame's, not a second "Anmeldung" here).
    const cards = [...document.querySelectorAll('[data-card]')].map((card) => card.getAttribute('data-card'))
    expect(cards).toEqual(['sign-in-ready', 'sign-in', 'sign-in-providers', 'sign-in-authentik'])
    const titles = [...document.querySelectorAll('h2')].map((title) => title.textContent)
    expect(titles).toEqual(['Bereit fürs Internet?', 'Anmeldung', 'Anmeldeanbieter', 'authentik in einem Schritt'])
    expect(server.calls.some((call) => call.url === '/api/v1/server/sign-in')).toBe(true)
    const rows = [...document.querySelectorAll('[data-testid="provider-list"] li')].map((row) => plain(row.textContent))
    for (const part of ['authentik', 'aktiv', 'über authentik eingerichtet']) expect(rows[0]).toContain(part)
    for (const part of ['Microsoft', 'aus']) expect(rows[1]).toContain(part)
    expect(rows[1]).not.toContain('über authentik eingerichtet')
  })

  it('opens the form with the fields in a fixed order and suggests the short name', async () => {
    await page.show(<Cards />)
    await page.click(page.button('Anbieter hinzufügen'))
    const form = document.querySelector('[data-testid="provider-form"]')!
    const labels = [...form.querySelectorAll('label, span')].map((item) => item.textContent?.trim() ?? '')
    const order = ['Name auf dem Knopf', 'Kurzname', 'Aussteller (Issuer)', 'Client-ID', 'Client-Geheimnis', 'Rückleitadresse für den Anbieter', 'Aktiv',
      'Neue Personen bekommen ein Konto', 'Der Anbieter prüft den zweiten Faktor selbst']
    const found = order.map((label) => labels.findIndex((text) => text.startsWith(label)))
    expect(found.every((index) => index >= 0)).toBe(true)
    expect([...found].sort((a, b) => a - b)).toEqual(found)
    await page.type(form.querySelector<HTMLInputElement>('input'), 'Mein SSO')
    const values = [...form.querySelectorAll<HTMLInputElement>('input')].map((input) => input.value)
    expect(values).toContain('mein-sso')
    expect(values).toContain('https://paper.example.com/api/v1/oidc/mein-sso/callback')
  })

  it('asks with the number of accounts before another issuer takes the links', async () => {
    server.answers['GET /api/v1/oidc/admin/providers/3/impact?issuer=https%3A%2F%2Fother.example.com'] = { issuer_change: 2, count: 2, only: 0, only_names: [] }
    server.answers['PUT /api/v1/oidc/admin/providers/3'] = { ...AUTHENTIK, issuer: 'https://other.example.com', dropped: 2 }
    await page.show(<Cards />)
    await page.click(page.button('Bearbeiten'))
    const issuer = [...document.querySelectorAll<HTMLInputElement>('[data-testid="provider-form"] input')].find((input) => input.value === AUTHENTIK.issuer)
    await page.type(issuer, 'https://other.example.com')
    await page.click(page.button('Speichern', document.querySelector('[data-testid="provider-form"]')!))
    expect(plain(page.dialog?.textContent)).toContain('Ein anderer Aussteller ist ein anderer Anbieter. 2 Konten müssen sich danach neu verknüpfen.')
    expect(server.changes()).toEqual([])
    await page.inDialog('Speichern')
    expect(server.changes()).toEqual(['PUT /api/v1/oidc/admin/providers/3'])
  })

  it('lists the steps of the authentik button by their names, with the reason of the one that failed', async () => {
    server.answers['POST /api/v1/oidc/authentik/setup'] = {
      ok: false, links_dropped: 0, steps: [
        { key: 'reached', ok: true, detail: 'GET /admin/version/ 200' },
        { key: 'signingKey', ok: false, detail: 'POST 403', reason: 'token', status: 403 },
      ],
    }
    await page.show(<Cards />)
    const inputs = [...document.querySelectorAll<HTMLInputElement>('#sign-in-authentik input')]
    await page.type(inputs[0], 'https://auth.example.com')
    await page.type(inputs[1], 'one-time-token')
    await page.click(page.button('Einrichten'))
    const steps = plain(document.querySelector('[data-testid="authentik-steps"]')?.textContent)
    expect(steps).toContain('Verbindung zu authentik')
    expect(steps).toContain('Schlüssel zum Signieren')
    expect(steps).toContain('authentik hat das Token nicht angenommen (Antwort 403).')
    expect(steps).not.toContain('POST 403')
    // The token stays after a failure; the operator corrects and tries again.
    expect(inputs[1].value).toBe('one-time-token')
  })

  it("proposes the browser's address while nexpaper has none, and the button says so", async () => {
    server.answers['GET /api/v1/oidc/authentik/address'] = { ...ADDRESS, public_url: '', redirect_uri: '' }
    server.answers['GET /api/v1/settings'] = { public_url: '', password_login: true, two_factor_required: true }
    server.answers['GET /api/v1/server/sign-in'] = signIn({ public_url: '', public_url_effective: '' })
    await page.show(<Cards />)
    expect(document.querySelector('[data-testid="authentik-proposal"]')?.textContent).toBe(window.location.origin)
    expect(page.button('Übernehmen und einrichten')).toBeTruthy()
    expect(page.button('Nur übernehmen')).toBeTruthy()
  })

  it('asks before a new public address leaves the redirect addresses behind', async () => {
    server.fails['PUT /api/v1/settings'] = { status: 409, code: 'public_url_change', values: { count: 1, address: 'https://paper.example.com/api/v1/oidc/authentik/callback', hand: 1 } }
    await page.show(<Cards />)
    const field = [...document.querySelectorAll<HTMLInputElement>('#sign-in input')].find((input) => input.value === 'https://paper.example.com')
    await page.type(field, 'https://papers.example.com')
    await page.click(page.button('Speichern', document.querySelector('#sign-in')!))
    const asked = plain(page.dialog?.textContent)
    expect(asked).toContain('authentik kennt noch die Rückleitadresse https://paper.example.com/api/v1/oidc/authentik/callback.')
    expect(asked).toContain('Bei 1 von Hand eingetragenen Anbieter musst du die Rückleitadresse dort selbst anpassen.')
    delete server.fails['PUT /api/v1/settings']
    await page.inDialog('Speichern')
    const sent = server.calls.filter((call) => call.method === 'PUT' && call.url === '/api/v1/settings').map((call) => call.body)
    expect(sent).toEqual([
      { public_url: 'https://papers.example.com', confirm_address: false },
      { public_url: 'https://papers.example.com', confirm_address: true },
    ])
  })

  // A password account that comes in through a provider with "the provider checks the second factor itself" is not sent
  // away; both hints under "Require a second factor" say so and name that switch (the module's words since E36).
  for (const language of ['de', 'en'] as const) {
    for (const own of [true, false]) {
      it(`names the provider switch that exempts a sign-in (${language}, ${own ? 'with' : 'without'} an own second factor)`, async () => {
        await changeLanguage(language, false)
        auth.me = { ...me, two_factor: own }
        server.answers['GET /api/v1/server/sign-in'] = signIn({ factor_required: false, factor_may_go_on: own })
        await page.show(<Cards />)
        const card = plain(document.querySelector('#sign-in')?.textContent)
        const name = i18n.t('oidc.admin.trustsSecondFactor')
        const hint = plain(own ? `${i18n.t('account.factorRequiredSwitchHint')} ${i18n.t('account.factorRequiredExempt', { trusts: name })}` : `${i18n.t('account.ownSecondFactorFirst')} ${i18n.t('account.factorRequiredExemptLocked', { trusts: name })}`)
        expect(card).toContain(hint)
        // The words of the switch itself between the quotes of the sentence, not a gap.
        const [open, close] = language === 'de' ? ['„', '“'] : ['“', '”']
        expect(card).toContain(`${open}${name}${close}`)
      })
    }
  }
})

describe('the account page', () => {
  // A row of `GET /api/v1/oidc/me` (the sign-in module's `linking.overview`, and nexpaper's `address`).
  const row = { managed: '', linked: false, only: false, confirm: 'password', confirm_label: '', address: null }

  beforeEach(() => {
    auth.status = 'signedIn'
    server.answers['GET /api/v1/auth/passkeys'] = []
    server.answers['GET /api/v1/auth/sessions'] = []
    server.answers['GET /api/v1/oidc/me'] = [
      { ...row, slug: 'authentik', label: 'authentik', linked: true, address: 'jule@work.example.com' },
      { ...row, slug: 'entra', label: 'Microsoft' },
    ]
  })

  it('has a row per provider, links with the password and offers the address the provider knows', async () => {
    server.answers['POST /api/v1/oidc/entra/link'] = { url: 'https://login.microsoftonline.com/authorize' }
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    await page.show(<SettingsRoutes />, '/konto?tab=security&linked=authentik')
    expect(page.text).toContain('Dein Konto ist jetzt mit authentik verknüpft.')
    const rows = [...document.querySelectorAll('[data-testid="my-providers"] li')].map((row) => plain(row.textContent))
    expect(rows[0]).toContain('Verknüpft')
    expect(rows[0]).toContain('authentik kennt dich als jule@work.example.com.')
    expect(rows[1]).toContain('Nicht verknüpft')
    // "Verknüpfen: Microsoft" (sm, the module's kind and symbol), then the own password in a window of the kit.
    const link = page.button('Verknüpfen: Microsoft')!
    expect([link.dataset.kind, link.dataset.size]).toEqual(['secondary', 'sm'])
    await page.click(link)
    expect(page.dialog?.querySelector('h2')?.textContent).toBe('Verknüpfen: Microsoft')
    await page.type(page.dialog!.querySelector<HTMLInputElement>('input[type="password"]'), 'geheimwort')
    await page.inDialog('Verknüpfen')
    expect(server.called('POST', '/api/v1/oidc/entra/link')?.body).toEqual({ password: 'geheimwort' })
    expect(assign).toHaveBeenCalledWith('https://login.microsoftonline.com/authorize')
  })

  /** Opens "Übernehmen" in the row and sends the password; the dialog as it stands afterwards. */
  async function take(password: string) {
    if (!page.dialog) await page.click(page.button('Übernehmen'))
    await page.type(page.dialog!.querySelector<HTMLInputElement>('input[type="password"]'), password)
    await page.inDialog('Übernehmen')
  }

  it('takes the address of the provider only with the own password, and with a mail server says that a link waits', async () => {
    auth.me = { ...me, mail_links: true }
    server.answers['POST /api/v1/oidc/me/address'] = { ...me, email_pending: 'jule@work.example.com' }
    await page.show(<SettingsRoutes />, '/settings/security')
    await page.click(page.button('Übernehmen'))
    // Nothing goes out by the click alone, nor without a password.
    expect(server.called('POST', '/api/v1/oidc/me/address')).toBeUndefined()
    expect(plain(page.dialog?.textContent)).toContain('jule@work.example.com wird die Mailadresse deines Kontos. Sie gilt erst, wenn du den Link in der Mail an sie geöffnet hast. Bestätige mit deinem Passwort.')
    expect([...page.dialog!.querySelectorAll('button')].find((button) => plain(button.textContent) === 'Übernehmen')!.disabled).toBe(true)
    await take('geheimwort')
    expect(server.called('POST', '/api/v1/oidc/me/address')?.body).toEqual({ slug: 'authentik', password: 'geheimwort' })
    expect(page.dialog).toBeNull()
    expect(page.text).toContain('Link an jule@work.example.com verschickt. Die Adresse gilt erst, wenn du ihn geöffnet hast.')
    expect(page.text).not.toContain('Die Adresse gilt jetzt für dein Konto.')
  })

  it.each([['jule@work.example.com', false], ['jule@home.example.com', true]] as const)('does not offer an address again while its link waits (%s waits)', async (email_pending, offered) => {
    auth.me = { ...me, mail_links: true, email_pending }
    await page.show(<SettingsRoutes />, '/settings/security')
    expect(page.button('Lösen: authentik')).toBeDefined()
    expect(page.button('Übernehmen') !== undefined).toBe(offered)
    expect(page.text.includes('authentik kennt dich als')).toBe(offered)
  })

  it('says without a mail server that the address counts at once, and what is missing for the mail intake', async () => {
    auth.me = { ...me, mail_links: false }
    server.answers['POST /api/v1/oidc/me/address'] = { ...me, email: 'jule@work.example.com', email_confirmed: false, email_pending: '' }
    await page.show(<SettingsRoutes />, '/settings/security')
    await page.click(page.button('Übernehmen'))
    expect(plain(page.dialog?.textContent)).not.toContain('Link in der Mail')
    await take('geheimwort')
    expect(page.text).toContain('Die Adresse gilt jetzt für dein Konto. Für Dokumente per Mail zählt sie erst, wenn sie bestätigt ist.')
    expect(page.text).not.toContain('verschickt')
  })

  it('keeps the window open with a wrong password, says so and takes the next try', async () => {
    server.fails['POST /api/v1/oidc/me/address'] = { status: 401, code: 'wrong_password' }
    await page.show(<SettingsRoutes />, '/settings/security')
    await take('falsch')
    expect(plain(page.dialog?.textContent)).toContain('Das Passwort stimmt nicht.')
    expect(page.text).not.toContain('Die Adresse gilt jetzt für dein Konto.')
    delete server.fails['POST /api/v1/oidc/me/address']
    server.answers['POST /api/v1/oidc/me/address'] = { ...me, email: 'jule@work.example.com', email_pending: '' }
    await take('geheimwort')
    expect(server.calls.filter((call) => call.url === '/api/v1/oidc/me/address').map((call) => call.body)).toEqual([
      { slug: 'authentik', password: 'falsch' }, { slug: 'authentik', password: 'geheimwort' },
    ])
    expect(page.dialog).toBeNull()
    expect(page.text).toContain('Die Adresse gilt jetzt für dein Konto.')
  })

  it('keeps the last link of an account without a password', async () => {
    auth.me = { ...me, sign_in: 'oidc' }
    server.answers['GET /api/v1/oidc/me'] = [{ ...row, slug: 'authentik', label: 'authentik', linked: true, only: true, confirm: 'provider', confirm_label: 'authentik', address: 'jule@work.example.com' }]
    await page.show(<SettingsRoutes />, '/konto?tab=security')
    expect(page.text).toContain('Dieses Konto meldet sich nur über authentik an.')
    expect(page.button('Lösen: authentik')).toBeUndefined()
    expect(page.button('Lösen')).toBeUndefined()
    // Its address follows the provider anyway: nothing to take over.
    expect(page.button('Übernehmen')).toBeUndefined()
  })

  it('lets an account without a password link another provider, confirmed by the one it has', async () => {
    auth.me = { ...me, sign_in: 'oidc' }
    server.answers['GET /api/v1/oidc/me'] = [
      { ...row, slug: 'authelia', label: 'Authelia', linked: true, only: true, confirm: 'provider', confirm_label: 'Authelia' },
      { ...row, slug: 'pocket', label: 'Pocket ID', confirm: 'provider', confirm_label: 'Authelia' },
    ]
    server.answers['POST /api/v1/oidc/pocket/link'] = { url: 'https://authelia.example.com/authorize' }
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    await page.show(<SettingsRoutes />, '/settings/security?error=oidc_confirm_stale')
    expect(page.text).toContain('Deine Anmeldung bei diesem Anbieter liegt zu lange zurück.')
    await page.click(page.button('Verknüpfen: Pocket ID'))
    expect(plain(page.dialog?.textContent)).toContain('Du meldest dich zuerst noch einmal bei Authelia an')
    expect(page.dialog!.querySelector('input')).toBeNull()
    await page.inDialog('Verknüpfen')
    expect(server.called('POST', '/api/v1/oidc/pocket/link')?.body).toEqual({ password: '' })
    expect(assign).toHaveBeenCalledWith('https://authelia.example.com/authorize')
  })

  it.each([['password', 'sondern mit Passwort'], ['oidc', 'sondern über einen anderen verknüpften Anbieter']] as const)('asks before it unlinks and says how the account signs in afterwards (%s)', async (sign_in, words) => {
    auth.me = { ...me, sign_in }
    server.answers['DELETE /api/v1/oidc/authentik/link'] = 204
    await page.show(<SettingsRoutes />, '/settings/security')
    await page.click(page.button('Lösen: authentik'))
    expect(plain(page.dialog?.textContent)).toContain(words)
    expect(server.called('DELETE', '/api/v1/oidc/authentik/link')).toBeUndefined()
    await page.inDialog('Verknüpfung lösen')
    expect(server.called('DELETE', '/api/v1/oidc/authentik/link')).toBeDefined()
    expect(page.text).toContain('Die Verknüpfung mit authentik ist gelöst.')
  })

  it("says beside devices and keys that they wait for a second factor of the account's own", async () => {
    auth.me = { ...me, keys_wait_for_second_factor: true }
    server.answers['GET /api/v1/devices'] = []
    server.answers['GET /api/v1/api-keys'] = { allowed: true, keys: [] }
    server.answers['GET /api/v1/push'] = { key: '', devices: [] }
    server.answers['GET /api/v1/connections/keys'] = { app: 'nexpaper', api: true, mcp: null, programs: false, api_path: '/api/v1', mcp_path: null, keys_wait: true, warn_days: 7, kinds: [], keys: [], address: 'https://paper.example.com' }
    await page.show(<SettingsRoutes />, '/konto?tab=devices')
    // Beside the devices (their card) and beside the keys (the module's own hint in its card).
    expect(document.querySelector('[data-card="devices"] [data-testid="keys-wait"]')?.textContent).toContain('Geräte und API-Schlüssel wirken erst, wenn du einen zweiten Faktor einrichtest.')
    expect(document.querySelector('[data-testid="keys-wait"] a')?.getAttribute('href')).toBe('/settings/security')
  })
})

describe('the account list', () => {
  it("marks the providers an account is linked to and unlinks it with the operator's password", async () => {
    auth.status = 'signedIn'
    server.answers['GET /api/v1/accounts'] = [{ ...me, id: 7, name: 'tom', display_name: '', role: 'member', locked: false, blocked: false, has_password: true, created_at: '2026-10-01T10:00:00Z', last_seen_at: null, ai_allowed: true }]
    server.answers['GET /api/v1/invites'] = []
    server.answers['GET /api/v1/oidc/admin/links'] = [{ account_id: 7, provider_id: 3, slug: 'authentik', label: 'authentik' }]
    server.answers['DELETE /api/v1/oidc/admin/accounts/7/links/3'] = 204
    await page.show(<AccountsTab />)
    // The provider is a badge of the row (the shared account module's list).
    expect(document.querySelector('[data-testid="account-row-tom"]')?.textContent).toContain('authentik')
    await page.click(page.button('Verwalten', document.querySelector<HTMLElement>('[data-testid="account-row-tom"]')!))
    await page.click(page.button('Verknüpfung mit authentik lösen', page.dialog!))
    expect(plain(page.dialog?.textContent)).toContain('über authentik')
    await page.type(page.dialog!.querySelector<HTMLInputElement>('input[type="password"]'), 'geheimwort')
    await page.inDialog('Verknüpfung mit authentik lösen')
    expect(server.called('DELETE', '/api/v1/oidc/admin/accounts/7/links/3')?.body).toEqual({ current_password: 'geheimwort' })
  })
})
