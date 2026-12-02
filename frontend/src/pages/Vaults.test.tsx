/**
 * The vaults page against test data: the cards with their members and rights, the documents shared one by one, the open
 * links, sharing a vault in the dialog of the shared module teilen and leaving one from its card, the settings of a vault
 * (its reference field, deleting a shared one), the operator's button for a shared vault, and the operator's settings for
 * links to the outside.
 */
import { act } from 'react'

import type { Me } from '../api/client'
import { changeLanguage } from '../i18n'
import { INBOX_CHANGED } from '../lib/say'
import { Page, Server, plain } from '../test/harness'
import { idle } from '../test/wait'
import { FeaturesCard } from './settings/FeaturesCard'
import { Interfaces } from './settings/KeysCards'
import { VaultsPage } from './VaultsPage'

const me: Me = {
  id: 1, name: 'jule', display_name: 'Jule', role: 'operator', sign_in: 'password', email: '', language: 'de', email_confirmed: false,
  email_pending: '', oidc_linked: false, two_factor: true, totp: true, passkeys: 0, two_factor_recovery_left: 8, avatar: null, version: '0.0.1',
  whats_new_seen: '0.0.1', session_stage: 'full', profile: { mode: 'system', quick_start: true, view: 'list', default_vault: 7, timezone: 'Europe/Berlin', timezone_source: 'browser', ai: true, notify_login: true, deadlines: true },
}
const auth = { status: 'signedIn', me: me as Me | null, setMe: vi.fn(), refresh: vi.fn(async () => undefined), signOut: vi.fn(async () => undefined) }
vi.mock('../state/auth', () => ({ useAuth: () => auth }))

/** The kit's box to tick (`CheckboxRow`) by its label. */
function tick(label: string): HTMLInputElement {
  const named = [...document.querySelectorAll<HTMLLabelElement>('label')].find((item) => item.textContent === label)
  const found = named ? (document.getElementById(named.htmlFor) as HTMLInputElement | null) : null
  expect(found, label).toBeTruthy()
  expect(found!.type).toBe('checkbox')
  return found!
}

const server = new Server()
const page = new Page()

const people = [
  { id: 1, name: 'jule', display_name: 'Jule' },
  { id: 2, name: 'tom', display_name: 'Tom' },
  { id: 3, name: 'lea', display_name: 'Lea' },
]
const mineVault = { id: 7, name: 'Jule', icon: 'user', personal_of: 1, my_right: 'manage', documents: 1, size: 1.2e9, members: [{ user_id: 1, name: 'jule', display_name: 'Jule', right: 'manage' }] }
const toms = { id: 8, name: 'Tom', icon: 'user', personal_of: 2, my_right: 'read', documents: 167, size: 900e6, members: [{ user_id: 2, name: 'tom', display_name: 'Tom', right: 'manage' }, { user_id: 1, name: 'jule', display_name: 'Jule', right: 'read' }] }
const house = {
  id: 9, name: 'Haushalt', icon: 'home', personal_of: null, my_right: 'manage', documents: 1637, size: 5e9,
  members: [{ user_id: 1, name: 'jule', display_name: 'Jule', right: 'manage' }, { user_id: 2, name: 'tom', display_name: 'Tom', right: 'edit' }, { user_id: 3, name: 'lea', display_name: 'Lea', right: 'read' }],
}
const doc = { id: 30, vault_id: 99, owner: { id: 3, name: 'lea', display_name: 'Lea' }, title: 'Zahnreinigung', sender: { id: 1, name: 'Zahnarztpraxis' }, date: '2026-10-02', my_right: 'read', via_share: true }

beforeEach(async () => {
  await changeLanguage('de', false)
  auth.me = me
  server.answers = {
    'GET /api/v1/vaults': [mineVault, toms, house],
    'GET /api/v1/people': people,
    // Only the documents seen through a share alone: the server filters (the page asks for no other).
    'GET /api/v1/documents?via_share=true&after=0&limit=500': { items: [doc], next: null },
    'GET /api/v1/links': [
      { id: 4, document_id: 30, document_title: 'Mietvertrag', recipient: 'Steuerbüro', until: '2026-10-31T10:00:00Z', opened_count: 3, status: 'active' },
      { id: 5, document_id: 30, document_title: 'Alt', recipient: 'X', until: '2026-01-01T10:00:00Z', opened_count: 0, status: 'expired' },
    ],
  }
  server.fails = {}
  server.install()
})
afterEach(() => {
  page.close()
  vi.unstubAllGlobals()
})

describe('the cards', () => {
  it('show every vault with its size, who is in and with which right, and the own one as mine', async () => {
    await page.show(<VaultsPage />, '/tresore')
    const text = page.box.textContent ?? ''
    expect(page.box.querySelector('h1')!.textContent).toBe('Tresore')
    expect(text).toContain('Mein Tresor')
    // Sizes as a disk counts them (1.2e9 bytes are 1,2 GB), numbers with the separator of the language.
    expect(text).toContain('persönlich · 1 Dokument · 1,2 GB')
    expect(text).toContain('persönlicher Tresor von Tom · 167 Dokumente · 900 MB')
    expect(text).toContain('gemeinsam · 1.637 Dokumente · 5 GB')
    expect(text).toContain('hierhin gehen deine Uploads')
    const cards = page.box.querySelectorAll('section.card')
    expect([...cards[1].querySelectorAll('li')].map((li) => li.textContent)).toEqual(['TTomVerwalten', 'JDuLesen'])
  })

  it('offer sharing and the settings only where the person manages, and leaving where it does not', async () => {
    await page.show(<VaultsPage />, '/tresore')
    for (const name of ['Mein Tresor', 'Haushalt']) {
      expect(page.button(`Teilen: ${name}`)).toBeTruthy()
      expect(page.button(`Einstellungen: ${name}`)).toBeTruthy()
      expect(page.button(`Verlassen: ${name}`)).toBeUndefined()
    }
    expect(page.button('Teilen: Tom')).toBeUndefined()
    expect(page.button('Einstellungen: Tom')).toBeUndefined()
    expect(page.button('Verlassen: Tom')).toBeTruthy()
  })

  it('list the documents shared one by one and the open links, and revoke a link', async () => {
    server.answers['DELETE /api/v1/documents/30/links/4'] = 204
    await page.show(<VaultsPage />, '/tresore')
    expect(page.text).toContain('Einzeln mit mir geteilt')
    expect(page.text).toContain('von Lea · Zahnarztpraxis · 02.10.2026')
    expect(page.text).not.toContain('Alt für X')
    expect(page.text).toContain('Mietvertrag für Steuerbüro')
    expect(page.text).toContain('bis 31.10.2026 · 3× geöffnet')
    await page.click(page.button('Zurückziehen'))
    expect(server.changes()).toEqual([])
    await page.inDialog('Link zurückziehen')
    expect(server.changes()).toEqual(['DELETE /api/v1/documents/30/links/4'])
    expect(page.text).not.toContain('Mietvertrag für Steuerbüro')
  })

  it('open the document from the whole row, and show the right as a note, not as a button', async () => {
    await page.show(<VaultsPage />, '/tresore')
    const row = [...page.box.querySelectorAll('a')].find((a) => a.textContent?.includes('Zahnreinigung'))!
    expect(row.getAttribute('href')).toBe('/dokument/30')
    expect(row.textContent).toContain('nur lesen')
    // Nothing on the row is a button of its own that does nothing.
    expect(row.querySelector('button')).toBeNull()
  })

  it('fetch every document shared one by one, page after page', async () => {
    server.answers['GET /api/v1/documents?via_share=true&after=0&limit=500'] = { items: [doc], next: 30 }
    server.answers['GET /api/v1/documents?via_share=true&after=30&limit=500'] = { items: [{ ...doc, id: 640, title: 'Spät geteilt' }], next: null }
    await page.show(<VaultsPage />, '/tresore')
    expect(page.text).toContain('Zahnreinigung')
    expect(page.text).toContain('Spät geteilt')
  })

  it('say where uploads go when the person chose no vault: into their own', async () => {
    auth.me = { ...me, profile: { ...me.profile, default_vault: null } }
    await page.show(<VaultsPage />, '/tresore')
    const cards = page.box.querySelectorAll('section.card')
    expect(cards[0].textContent).toContain('hierhin gehen deine Uploads')
    expect(cards[2].textContent).not.toContain('hierhin gehen deine Uploads')
  })

  it('say what a personal vault means', async () => {
    await page.show(<VaultsPage />, '/tresore')
    expect(page.text).toContain('Ein persönlicher Tresor heißt, dass nexpaper ihn niemand anderem zeigt.')
  })

  it('show a problem instead of nothing when the server does not answer', async () => {
    server.fails['GET /api/v1/vaults'] = { status: 500, code: 'internal_error' }
    await page.show(<VaultsPage />, '/tresore')
    expect(page.box.querySelector('[role="alert"]')).toBeTruthy()
  })
})

describe('who is in a vault', () => {
  const sharingOfHouse = {
    thing: { kind: 'vault', id: 9, name: 'Haushalt' },
    levels: ['read', 'edit', 'manage'],
    default_level: 'read',
    owner: null,
    people: [
      { person: { id: 1, name: 'Jule', picture: null, letter: 'J', hue: 40, color: null }, level: 'manage', since: null },
      { person: { id: 2, name: 'Tom', picture: null, letter: 'T', hue: 80, color: null }, level: 'edit', since: null },
    ],
    me: { id: 1, level: 'manage', operator: true, may_leave: true, leave_refused: null },
    guest: { offered: false, allowed: false, link: null },
  }
  const everybody = { people: [
    { id: 2, name: 'Tom', picture: null, letter: 'T', hue: 80, color: null },
    { id: 3, name: 'Lea', picture: '/api/v1/avatars/3?v=1764567890', letter: 'L', hue: 120, color: null },
  ] }

  it('is shared in the dialog of the shared module: a tap shares at once, and the cards count anew', async () => {
    server.answers['GET /api/sharing/vault/9'] = sharingOfHouse
    server.answers['GET /api/sharing/people'] = everybody
    server.answers['PUT /api/sharing/vault/9/people/3'] = { ...sharingOfHouse, people: [...sharingOfHouse.people, { person: everybody.people[1], level: 'read', since: null }] }
    await page.show(<VaultsPage />, '/tresore')
    const before = server.calls.filter((c) => c.url === '/api/v1/vaults').length
    await page.click(page.button('Teilen: Haushalt'))
    await idle()
    const dialog = document.querySelector('[data-testid="share-dialog"]')!
    expect(dialog.textContent).toContain('„Haushalt“ teilen')
    // The levels of a vault, the hint about new people (with the accounts' page for the operator), no guest link.
    expect(dialog.textContent).toContain('Verwalten')
    expect(dialog.textContent).toContain('Konten öffnen')
    expect(dialog.textContent).not.toContain('Link für Gäste')
    await page.click(dialog.querySelector<HTMLButtonElement>('button[aria-label="Lea hinzufügen"]'))
    expect(server.changes()).toEqual(['PUT /api/sharing/vault/9/people/3'])
    expect(server.called('PUT', '/api/sharing/vault/9/people/3')!.body).toEqual({ level: 'read' })
    expect(server.calls.filter((c) => c.url === '/api/v1/vaults').length).toBe(before + 1)
    // The routes of before are not used any more.
    expect(server.calls.some((c) => c.url.includes('/members'))).toBe(false)
  })

  it('is left from the card where the person only reads, after asking', async () => {
    server.answers['DELETE /api/sharing/vault/8/people/1'] = 204
    await page.show(<VaultsPage />, '/tresore')
    await page.click(page.button('Verlassen: Tom'))
    expect(server.changes()).toEqual([])
    expect(plain(page.dialog!.textContent)).toContain('„Tom“ verlassen?')
    await page.inDialog('Abbrechen')
    expect(server.changes()).toEqual([])
    await page.click(page.button('Verlassen: Tom'))
    await page.inDialog('Verlassen')
    expect(server.changes()).toEqual(['DELETE /api/sharing/vault/8/people/1'])
  })
})

describe('the reference field of a vault (#13)', () => {
  const nameField = () => document.body.querySelector<HTMLInputElement>('input[aria-label="Name des Felds"]')
  const hide = () => {
    const label = [...document.body.querySelectorAll('label')].find((item) => item.textContent?.includes('Feld ausblenden'))
    return label?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? null
  }

  it('is set in the settings of the own vault too, and sent only when it changed', async () => {
    server.answers['PATCH /api/v1/vaults/7'] = { ...mineVault, reference_name: 'Patientenakte', reference_hidden: true }
    await page.show(<VaultsPage />, '/tresore')
    await page.click(page.button('Einstellungen: Mein Tresor'))
    expect(page.text).toContain('Aktenzeichen-Feld')
    expect(nameField()!.placeholder).toBe('Aktenzeichen')
    expect(hide()!.checked).toBe(false)
    await page.type(nameField(), '  Patientenakte ')
    await page.check(hide())
    await page.click(page.button('Speichern'))
    expect(server.changes()).toEqual(['PATCH /api/v1/vaults/7'])
    expect(server.called('PATCH', '/api/v1/vaults/7')!.body).toEqual({ reference_name: 'Patientenakte', reference_hidden: true })
  })

  it('sends only what changed, and an emptied name as the default', async () => {
    server.answers['GET /api/v1/vaults'] = [mineVault, toms, { ...house, reference_name: 'Patientenakte', reference_hidden: false }]
    server.answers['PATCH /api/v1/vaults/9'] = house
    await page.show(<VaultsPage />, '/tresore')
    expect(plain(page.box.querySelector('[data-testid="reference-note"]')!.textContent)).toBe('Das Aktenzeichen heißt hier „Patientenakte“.')
    await page.click(page.button('Einstellungen: Haushalt'))
    expect(nameField()!.value).toBe('Patientenakte')
    await page.type(nameField(), '')
    await page.click(page.button('Speichern'))
    expect(server.called('PATCH', '/api/v1/vaults/9')!.body).toEqual({ reference_name: '' })
  })

  it('shows on the card that the field is hidden', async () => {
    server.answers['GET /api/v1/vaults'] = [{ ...mineVault, reference_hidden: true }, toms, house]
    await page.show(<VaultsPage />, '/tresore')
    expect(page.box.querySelectorAll('[data-testid="reference-note"]')).toHaveLength(1)
    expect(plain(page.box.querySelector('[data-testid="reference-note"]')!.textContent)).toBe('Das Feld „Aktenzeichen“ ist ausgeblendet.')
  })

  it('sends nothing when nothing changed', async () => {
    await page.show(<VaultsPage />, '/tresore')
    await page.click(page.button('Einstellungen: Mein Tresor'))
    await page.click(page.button('Speichern'))
    expect(server.changes()).toEqual([])
    expect(page.dialog).toBeNull()
  })

  it('shows what the server refuses, and keeps the dialog open', async () => {
    // The server says `invalid_name`; the dialog names the field's name, not the vault's.
    server.fails['PATCH /api/v1/vaults/7'] = { status: 422, code: 'invalid_name' }
    await page.show(<VaultsPage />, '/tresore')
    await page.click(page.button('Einstellungen: Mein Tresor'))
    await page.type(nameField(), 'Akte')
    await page.click(page.button('Speichern'))
    expect(page.text).toContain('Der Name des Felds hat höchstens 40 Zeichen, ohne Steuerzeichen.')
    expect(server.changes()).toEqual(['PATCH /api/v1/vaults/7'])
    expect(page.button('Speichern')).toBeTruthy()
  })
})

describe('a shared vault', () => {
  it('is made by the operator, who has the button, and by nobody else', async () => {
    server.answers['POST /api/v1/vaults'] = { ...house, id: 10, name: 'Auto' }
    await page.show(<VaultsPage />, '/tresore')
    await page.click(page.button('Gemeinsamen Tresor anlegen'))
    await page.type(document.querySelector<HTMLInputElement>('input[placeholder="Auto"]'), '  Auto ')
    await page.click(page.button('Anlegen'))
    expect(server.called('POST', '/api/v1/vaults')!.body).toEqual({ name: 'Auto', icon: 'folder' })
    page.close()
    auth.me = { ...me, role: 'member' }
    await page.show(<VaultsPage />, '/tresore')
    expect(page.button('Gemeinsamen Tresor anlegen')).toBeUndefined()
  })

  it('is deleted from its dialog after asking, and an empty one needs no place for documents', async () => {
    server.answers['GET /api/v1/vaults'] = [mineVault, toms, { ...house, documents: 0 }]
    server.answers['DELETE /api/v1/vaults/9'] = 204
    await page.show(<VaultsPage />, '/tresore')
    await page.click(page.button('Einstellungen: Haushalt'))
    await page.inDialog('Tresor löschen')
    expect(page.dialog!.textContent).toContain('„Haushalt“ löschen?')
    expect(page.dialog!.querySelector('select')).toBeNull()
    // Abbrechen sends nothing and goes back to who is in.
    await page.inDialog('Abbrechen')
    expect(server.changes()).toEqual([])
    expect(page.text).toContain('Haushalt: Einstellungen')
    await page.inDialog('Tresor löschen')
    await page.inDialog('Löschen')
    expect(server.changes()).toEqual(['DELETE /api/v1/vaults/9'])
    expect(page.dialog).toBeNull()
  })

  it('sends the documents in it to a vault the person may add to, their own first, never one they only read', async () => {
    server.answers['DELETE /api/v1/vaults/9?move_to=7'] = 204
    await page.show(<VaultsPage />, '/tresore')
    await page.click(page.button('Einstellungen: Haushalt'))
    await page.inDialog('Tresor löschen')
    const choice = page.dialog!.querySelector('select')!
    // Tom's vault (read only) is no place for them.
    expect([...choice.options].map((o) => o.textContent)).toEqual(['Mein Tresor'])
    await page.inDialog('Löschen')
    expect(server.changes()).toEqual(['DELETE /api/v1/vaults/9?move_to=7'])
  })

  it('asks where the documents go when only its trash holds some', async () => {
    server.answers['GET /api/v1/vaults'] = [mineVault, toms, { ...house, documents: 0 }]
    server.fails['DELETE /api/v1/vaults/9'] = { status: 409, code: 'vault_not_empty' }
    server.answers['DELETE /api/v1/vaults/9?move_to=7'] = 204
    await page.show(<VaultsPage />, '/tresore')
    await page.click(page.button('Einstellungen: Haushalt'))
    await page.inDialog('Tresor löschen')
    await page.inDialog('Löschen')
    expect(page.dialog!.querySelector('select')).toBeTruthy()
    await page.inDialog('Löschen')
    expect(server.changes()).toEqual(['DELETE /api/v1/vaults/9', 'DELETE /api/v1/vaults/9?move_to=7'])
  })

  it('cannot be deleted while there is nowhere for its documents to go', async () => {
    server.answers['GET /api/v1/vaults'] = [{ ...toms }, house]
    await page.show(<VaultsPage />, '/tresore')
    await page.click(page.button('Einstellungen: Haushalt'))
    await page.inDialog('Tresor löschen')
    expect(page.dialog!.textContent).toContain('Es gibt keinen anderen Tresor, in den du Dokumente legen darfst.')
    expect(page.button('Löschen', page.dialog!)!.disabled).toBe(true)
  })

  it('is the only kind that offers it: a personal vault goes with its person', async () => {
    await page.show(<VaultsPage />, '/tresore')
    await page.click(page.button('Einstellungen: Mein Tresor'))
    expect(page.button('Tresor löschen')).toBeUndefined()
  })
})

describe('the switches for all accounts (links to the outside, upload requests, API keys)', () => {
  const settings = { links_allowed: true, link_max_days: 30, public_url: '', password_login: true, two_factor_required: false, oidc_second_factor_by_provider: false, backup_schedule: 'daily', backup_keep: 7, smtp_host: '', smtp_port: 587, smtp_security: 'starttls', smtp_user: '', smtp_password_set: false, smtp_from: '', api_keys_allowed: false, update_check: true }

  it('show the switch, the longest time and who has links open', async () => {
    server.answers['GET /api/v1/settings'] = settings
    server.answers['GET /api/v1/sharing/overview'] = { open_links: 2, people: 2, next_end: '2026-10-31T10:00:00Z' }
    await page.show(<FeaturesCard />, '/einstellungen?tab=sharing')
    expect(page.text).toContain('Funktionen für alle Konten')
    // E48: the card's line, the same in every app.
    expect(document.querySelector('[data-card="features"] h2 + p')!.textContent).toBe('Was jedes Konto auf diesem Server nutzen darf.')
    expect(page.text).toContain('Teilen per Link')
    expect(page.text).toContain('Gerade offen: 2 Links von 2 Personen, der nächste läuft am 31.10.2026 ab.')
    expect((document.querySelector('select') as HTMLSelectElement).value).toBe('30')
  })

  it('switch links off at once, and send the longest time chosen', async () => {
    server.answers['GET /api/v1/settings'] = settings
    server.answers['GET /api/v1/sharing/overview'] = { open_links: 0, people: 0, next_end: null }
    server.answers['PUT /api/v1/settings'] = { ...settings, link_max_days: 14 }
    await page.show(<FeaturesCard />, '/einstellungen?tab=sharing')
    expect(page.text).toContain('Gerade ist kein Link offen.')
    await page.choose(document.querySelector('select'), '14')
    expect(server.called('PUT', '/api/v1/settings')!.body).toEqual({ link_max_days: 14 })
    server.answers['PUT /api/v1/settings'] = { ...settings, links_allowed: false }
    // On and off is the kit's box to tick (`CheckboxRow`), never a sliding switch.
    expect(document.querySelector('[role="switch"]')).toBeNull()
    await page.click(tick('Teilen per Link'))
    expect(server.calls.filter((c) => c.method === 'PUT').at(-1)!.body).toEqual({ links_allowed: false })
    expect(document.querySelector('select')).toBeNull()
  })

  it('switch upload requests on, and then say how many take files and when the public address is missing', async () => {
    server.answers['GET /api/v1/settings'] = { ...settings, upload_requests_allowed: false }
    server.answers['GET /api/v1/sharing/overview'] = { open_links: 0, people: 0, next_end: null }
    server.answers['GET /api/v1/upload-requests/overview'] = { open_requests: 3, people: 2 }
    server.answers['PUT /api/v1/settings'] = { ...settings, upload_requests_allowed: true }
    await page.show(<FeaturesCard />, '/settings/general')
    const toggle = tick('Upload-Bitten erlauben')
    expect(toggle.checked).toBe(false)
    expect(document.querySelector('[data-testid="request-overview"]')).toBeNull()
    await page.click(toggle)
    expect(server.called('PUT', '/api/v1/settings')!.body).toEqual({ upload_requests_allowed: true })
    expect(document.querySelector('[data-testid="request-overview"]')!.textContent).toBe('Offen: 3 Bitten von 2 Personen.')
    expect(page.text).toContain('Ohne öffentliche Adresse (Server › Anmeldung) lässt sich keine Bitte erstellen.')
  })

  it('switch API keys for everybody under "Schnittstellen" now, no longer among the features', async () => {
    server.answers['GET /api/v1/settings'] = settings
    server.answers['GET /api/v1/sharing/overview'] = { open_links: 0, people: 0, next_end: null }
    await page.show(<FeaturesCard />, '/settings/general')
    expect(page.text).not.toContain('API-Token erlauben')
    page.close()
    server.answers['GET /api/v1/connections/interfaces'] = { api: false }
    server.answers['PUT /api/v1/connections/interfaces'] = { api: true }
    await page.show(<Interfaces />, '/settings/server-connections')
    const toggle = tick('Programmschnittstelle (API) für Mitglieder')
    expect(toggle.checked).toBe(false)
    await page.click(toggle)
    expect(server.called('PUT', '/api/v1/connections/interfaces')!.body).toEqual({ api: true })
    expect(tick('Programmschnittstelle (API) für Mitglieder').checked).toBe(true)
    expect(document.querySelector('[data-testid="interfaces-docs"]')!.getAttribute('href')).toBe('/api/v1/docs')
    // What the card "Schnittstelle" of the area "API" said stays in nexpaper's rows: the schema, connecting a device,
    // how a program signs in.
    const facts = document.querySelector('[data-card="interfaces"] [data-testid="interface-facts"], [data-testid="interface-facts"]')!
    expect(facts.querySelector('a')!.getAttribute('href')).toBe('/api/v1/openapi.json')
    expect(facts.textContent).toContain('POST /api/v1/devices/pair')
    expect(facts.textContent).toContain('Authorization: Bearer …')
    expect(facts.textContent).toContain('Gerät oder API-Schlüssel in der Kopfzeile jeder Anfrage')
  })
})

describe('after an upload', () => {
  it('the cards count anew at once', async () => {
    await page.show(<VaultsPage />, '/tresore')
    const before = server.calls.filter((c) => c.url === '/api/v1/vaults').length
    server.answers['GET /api/v1/vaults'] = [{ ...mineVault, documents: 2 }, toms, house]
    await act(async () => window.dispatchEvent(new Event(INBOX_CHANGED)))
    await idle()
    expect(server.calls.filter((c) => c.url === '/api/v1/vaults').length).toBe(before + 1)
    expect(page.box.textContent).toContain('persönlich · 2 Dokumente')
  })
})
