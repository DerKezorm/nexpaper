// Vorlage nexteilen 0.1.1
// @vitest-environment jsdom
/**
 * The dialog "Share" in the app (plan "Teilen – Modul"): every account of the server as a picture with its name, the
 * search narrows them and finds one by its address, who has access is grey with a tick, a tap shares with the chosen
 * level, "Has access" with the owner on top, changing and removing, one's own row that only reads and leaves after
 * asking (a thing without an owner too, the last manager staying), the hint about inviting (the link only for an
 * operator), the guest link, and an answer of another form that breaks nothing. Copied once by
 * bauplaene/teilen/tools/sync.py to `frontend/src/nexteilen.test.tsx`; then the app's file. Fill in the places marked
 * APP.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { NexuiLanguage } from './vendor/nexui'
import { ADDRESS_DELAY, ShareDialog } from './vendor/nexteilen/ShareDialog'
import type { SharePerson, ShareRequest, Sharing } from './vendor/nexteilen/teilen'

// APP: where the app mounts the routes, its kind of thing and its accounts page.
const BASE = '/api/sharing'
const KIND = 'vault'
const ACCOUNTS = '/settings/accounts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const person = (id: number, name: string): SharePerson => ({ id, name, picture: null, letter: name.slice(0, 1), hue: id * 40, color: null })
const OLGA = person(1, 'Olga Owner')
const FINN = person(2, 'Finn Friend')
const ANA = person(3, 'Ana Other')
const BEN = person(4, 'Ben Brother')

let root: Root
let box: HTMLDivElement
let calls: { path: string; method: string; body?: unknown; query?: Record<string, string | undefined> }[]
let state: Sharing
let raw: unknown
let refuse: string | null

function fresh(): Sharing {
  return {
    thing: { kind: KIND, id: 7, name: 'Familie' },
    levels: ['read', 'edit'],
    default_level: 'read',
    owner: OLGA,
    people: [{ person: FINN, level: 'edit', since: '2026-12-01T20:00:00+00:00' }],
    me: { id: 1, level: 'owner', operator: true, may_leave: false, leave_refused: 'share_owner' },
    guest: { offered: true, allowed: true, link: null },
  }
}

const request: ShareRequest = async <T,>(path: string, init?: { method?: string; query?: Record<string, string | undefined>; body?: unknown }) => {
  const method = init?.method ?? 'GET'
  calls.push({ path, method, body: init?.body, query: init?.query })
  if (refuse && method !== 'GET') throw { detail: { code: refuse } }
  if (path === `${BASE}/people`) {
    if (init?.query?.address) return { people: init.query.address === 'ben@example.com' ? [BEN] : [] } as T
    return { people: [FINN, ANA] } as T
  }
  if (raw !== null) return raw as T
  const at = `${BASE}/${KIND}/7`
  if (method === 'PUT' && path.startsWith(`${at}/people/`)) {
    const id = Number(path.split('/').pop())
    const level = (init?.body as { level: 'read' | 'edit' }).level
    const known = [FINN, ANA, BEN].find((item) => item.id === id)!
    const others = state.people.filter((row) => row.person.id !== id)
    state = { ...state, people: [...others, { person: known, level, since: null }] }
  } else if (method === 'DELETE' && path.startsWith(`${at}/people/`)) {
    const id = Number(path.split('/').pop())
    state = { ...state, people: state.people.filter((row) => row.person.id !== id) }
  } else if (method === 'PUT' && path === `${at}/guest-link`) {
    const expires = (init?.body as { expires_on: string | null }).expires_on
    state = { ...state, guest: { ...state.guest, link: { url: 'https://time.example.com/abo/abc', feed: 'https://time.example.com/abo/abc.ics', since: null, expires_on: expires, readable: true, holds: true } } }
  } else if (method === 'DELETE' && path === `${at}/guest-link`) {
    state = { ...state, guest: { ...state.guest, link: null } }
  }
  return state as T
}

let closed: number
let left: number

async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

async function open(): Promise<void> {
  await act(async () => {
    root.render(
      <NexuiLanguage language="de">
        <ShareDialog kind={KIND} id={7} name="Familie" request={request} base={BASE} accountsHref={ACCOUNTS} onClose={() => (closed += 1)} onLeave={() => (left += 1)} />
      </NexuiLanguage>,
    )
  })
  await settle()
}

const tiles = () => [...box.ownerDocument.querySelectorAll<HTMLButtonElement>('[data-testid="share-person"]')]
const names = () => tiles().map((item) => item.querySelector('[data-part="name"]')?.textContent?.trim())
const tile = (name: string) => tiles().find((item) => item.textContent?.includes(name))
const rows = () => [...box.ownerDocument.querySelectorAll('[data-testid="share-row"]')].map((row) => row.textContent ?? '')
const byTest = (id: string) => box.ownerDocument.querySelector<HTMLElement>(`[data-testid="${id}"]`)

async function type(value: string): Promise<void> {
  const field = byTest('share-search') as HTMLInputElement
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function click(element: HTMLElement | null | undefined): Promise<void> {
  expect(element).toBeTruthy()
  await act(async () => {
    element!.click()
  })
  await settle()
}

beforeEach(() => {
  calls = []
  state = fresh()
  raw = null
  refuse = null
  closed = 0
  left = 0
  box = document.createElement('div')
  document.body.appendChild(box)
  root = createRoot(box)
})

afterEach(() => {
  act(() => root.unmount())
  box.remove()
})

describe('nexteilen ShareDialog', () => {
  it('shows every account as a picture with its name, who has access grey with a tick', async () => {
    await open()
    expect(byTest('share-dialog')?.textContent).toContain('„Familie“ teilen')
    expect(names()).toEqual(['Finn Friend', 'Ana Other'])
    expect(tile('Finn')?.disabled).toBe(true)
    expect(tile('Finn')?.dataset.state).toBe('has')
    expect(tile('Finn')?.querySelector('[data-part="tick"]')).not.toBeNull()
    expect(tile('Ana')?.disabled).toBe(false)
  })

  it('narrows the row by the start of a word of the name', async () => {
    await open()
    await type('oth')
    expect(names()).toEqual(['Ana Other'])
    await type('zz')
    expect(tiles()).toEqual([])
    expect(byTest('share-nobody')?.textContent).toContain('Niemand')
  })

  it('finds the one account with an address, asking the server after a pause', async () => {
    await open()
    await type('ben@example.com')
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ADDRESS_DELAY + 50))
    })
    await settle()
    expect(calls.some((call) => call.query?.address === 'ben@example.com')).toBe(true)
    expect(names()).toEqual(['Ben Brother'])
  })

  it('shares with the chosen level when a person is tapped, and lists the person under "Has access"', async () => {
    await open()
    await click(byTest('share-level-edit'))
    await click(tile('Ana'))
    const put = calls.find((call) => call.method === 'PUT')
    expect(put?.path).toBe(`${BASE}/${KIND}/7/people/3`)
    expect(put?.body).toEqual({ level: 'edit' })
    expect(rows().some((row) => row.includes('Ana Other'))).toBe(true)
    expect(tile('Ana')?.dataset.state).toBe('has')
  })

  it('puts the owner on top, changes a level and removes a person', async () => {
    await open()
    expect(byTest('share-owner')?.textContent).toContain('Olga Owner')
    expect(byTest('share-owner')?.textContent).toContain('Eigentümer')
    const select = box.ownerDocument.querySelector<HTMLSelectElement>('[data-testid="share-row-level"]')!
    await act(async () => {
      select.value = 'read'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ level: 'read' })
    await click(byTest('share-remove'))
    expect(calls.some((call) => call.method === 'DELETE' && call.path.endsWith('/people/2'))).toBe(true)
    expect(rows()).toEqual([])
    expect(byTest('share-only-you')).not.toBeNull()
  })

  it('shows the own row of somebody who manages only to read, and leaves after asking', async () => {
    // A thing without an owner (a space): whoever asks is among the people.
    state = {
      ...fresh(),
      owner: null,
      levels: ['edit', 'manage'],
      default_level: 'edit',
      people: [
        { person: OLGA, level: 'manage', since: null },
        { person: FINN, level: 'manage', since: null },
      ],
      me: { id: 1, level: 'manage', operator: true, may_leave: true, leave_refused: null },
    }
    await open()
    expect(byTest('share-owner')).toBeNull()
    const me = byTest('share-me')!
    expect(me.textContent).toContain('Olga Owner')
    expect(me.textContent).toContain('Du')
    expect(me.textContent).toContain('Verwalten')
    expect(me.querySelector('select')).toBeNull()
    expect(me.querySelector('[data-testid="share-remove"]')).toBeNull()
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toContain('Finn Friend')
    expect(tile('Finn')?.dataset.state).toBe('has')
    await click(byTest('share-leave'))
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false)
    const ask = byTest('share-leave-ask')!
    expect(ask.textContent).toContain('„Familie“ verlassen?')
    await click([...ask.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Verlassen')))
    expect(calls.filter((call) => call.method === 'DELETE').map((call) => call.path)).toEqual([`${BASE}/${KIND}/7/people/1`])
    expect(left).toBe(1)
    expect(closed).toBe(1)
  })

  it('says why the last manager stays, and the owner has nothing to leave', async () => {
    state = {
      ...fresh(),
      owner: null,
      levels: ['edit', 'manage'],
      default_level: 'edit',
      people: [
        { person: OLGA, level: 'manage', since: null },
        { person: FINN, level: 'edit', since: null },
      ],
      me: { id: 1, level: 'manage', operator: true, may_leave: false, leave_refused: 'share_last_manager' },
    }
    await open()
    expect(byTest('share-leave')).toBeNull()
    expect(byTest('share-me')?.textContent).toContain('Gib erst jemand anderem „Verwalten“')
    act(() => root.unmount())
    root = createRoot(box)
    state = fresh()
    await open()
    expect(byTest('share-me')).toBeNull()
    expect(byTest('share-leave')).toBeNull()
    expect(byTest('share-owner')?.textContent).toContain('Du')
  })

  it('tells who invites new people, with the link only for an operator', async () => {
    await open()
    expect(byTest('share-invite')?.textContent).toContain('Einstellungen › Server › Konten')
    expect(byTest('share-invite-link')?.getAttribute('href')).toBe(ACCOUNTS)
    act(() => root.unmount())
    root = createRoot(box)
    state = { ...fresh(), me: { id: 5, level: 'manage', operator: false, may_leave: true, leave_refused: null } }
    await open()
    expect(byTest('share-invite')).not.toBeNull()
    expect(byTest('share-invite-link')).toBeNull()
  })

  it('makes the guest link, shows its addresses and revokes it after asking', async () => {
    await open()
    await click(byTest('share-guest-make'))
    expect(calls.find((call) => call.path.endsWith('/guest-link'))?.body).toEqual({ expires_on: null })
    expect((byTest('share-guest-url')?.querySelector('input') as HTMLInputElement).value).toBe('https://time.example.com/abo/abc')
    expect(byTest('share-guest-feed')).not.toBeNull()
    await click(byTest('share-guest-revoke'))
    expect(calls.some((call) => call.method === 'DELETE' && call.path.endsWith('/guest-link'))).toBe(false)
    const ask = byTest('share-guest-revoke-ask')!
    await click([...ask.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Link widerrufen')))
    expect(calls.some((call) => call.method === 'DELETE' && call.path.endsWith('/guest-link'))).toBe(true)
    expect(byTest('share-guest-make')).not.toBeNull()
  })

  it('shows the reason of a refusal in its words and the server state again', async () => {
    await open()
    refuse = 'share_not_allowed'
    await click(tile('Ana'))
    expect(byTest('share-problem')?.textContent).toContain('Teilen darf nur')
  })

  it('an answer of another form breaks nothing', async () => {
    raw = []
    await open()
    expect(byTest('share-problem')).not.toBeNull()
    await click(byTest('share-done'))
    expect(closed).toBe(1)
  })
})
