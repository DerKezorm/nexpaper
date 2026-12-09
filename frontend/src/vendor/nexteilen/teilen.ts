// nexteilen in the browser: what the routes answer, how the page calls them, the words of the dialog, and the small
// rules the dialog follows (which people the search keeps, which level a tapped person gets). The dialog itself is
// ShareDialog.tsx (built from the ui kit). Copied unchanged into frontend/src/vendor/nexteilen/ by
// bauplaene/teilen/tools/sync.py; changed only there.

import { kitLanguageOf, ownTexts, useKitLanguage } from '../nexui'
import de from './teilen.de.json'
import en from './teilen.en.json'
import fr from './teilen.fr.json'
import it from './teilen.it.json'

/** The levels of a share, the same names in every app, weakest first. */
export const LEVELS = ['busy', 'read', 'edit', 'manage'] as const
export type ShareLevel = (typeof LEVELS)[number]

/** An account of the server as everybody may see it: never an address. `picture` the address of its own picture or
 * null; `letter` and `hue` the placeholder (konten's `avatarPlaceholder`), `color` the app's colour of this person. */
export type SharePerson = { id: number | string; name: string; picture: string | null; letter: string; hue: number; color: string | null }

/** A switch of a share beside its level, the app's own (since 0.1.2; nexdiary `with_values`): its key, its words per
 * language (English always) and whether a new share starts with it on. */
export type ShareOption = { key: string; words: Record<string, string>; default: boolean }

/** `options`: every switch of the app as this share has it (since 0.1.2; `readSharing` always fills it, empty without
 * switches; optional so that an app's own answers of 0.1.1 still fit). */
export type ShareRow = { person: SharePerson; level: ShareLevel; since: string | null; options?: Record<string, boolean> }

export type GuestLinkView = {
  url: string | null
  feed: string | null
  since: string | null
  expires_on: string | null
  readable: boolean
  holds: boolean
}

/** Who asks: its id, `owner` or its level, whether it is an operator, and whether it may leave the thing (since 0.1.1;
 * `leave_refused` the code that keeps it: `share_owner`, `share_last_manager`, `share_alone`). */
export type ShareMe = { id: number | string; level: string | null; operator: boolean; may_leave: boolean; leave_refused: string | null }

/** `GET <base>/<kind>/<id>`: the dialog. `owner` null: a thing without an owner (a space), then the people include
 * whoever asks. */
export type Sharing = {
  thing: { kind: string; id: number | string; name: string }
  levels: ShareLevel[]
  default_level: ShareLevel
  /** The app's switches of a share (since 0.1.2); empty where it has none or the server is older (optional as in
   * `ShareRow`). */
  options?: ShareOption[]
  owner: SharePerson | null
  people: ShareRow[]
  me: ShareMe
  guest: { offered: boolean; allowed: boolean; link: GuestLinkView | null }
}

/** The app's way to call its server (its own client with its headers and its errors): `query` as search parameters,
 * `body` as JSON. A refusal rejects with something whose `code` (or `detail.code`) is the module's code. */
export type ShareRequest = <T>(path: string, init?: { method?: 'GET' | 'PUT' | 'POST' | 'DELETE'; query?: Record<string, string | undefined>; body?: unknown }) => Promise<T>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isId(value: unknown): value is number | string {
  return typeof value === 'number' || (typeof value === 'string' && value !== '')
}

/** A person as the routes give it; anything else is null (a different answer never breaks the dialog). */
export function readPerson(value: unknown): SharePerson | null {
  if (!isRecord(value) || !isId(value.id) || typeof value.name !== 'string') return null
  return {
    id: value.id,
    name: value.name,
    picture: typeof value.picture === 'string' && value.picture ? value.picture : null,
    letter: typeof value.letter === 'string' ? value.letter : value.name.slice(0, 1).toUpperCase() || '?',
    hue: typeof value.hue === 'number' ? value.hue : 0,
    color: typeof value.color === 'string' && value.color ? value.color : null,
  }
}

function readOption(value: unknown): ShareOption | null {
  if (!isRecord(value) || typeof value.key !== 'string' || !value.key || !isRecord(value.words)) return null
  const words: Record<string, string> = {}
  for (const [language, word] of Object.entries(value.words)) if (typeof word === 'string' && word) words[language] = word
  return { key: value.key, words, default: value.default === true }
}

function readSwitches(value: unknown, options: ShareOption[]): Record<string, boolean> {
  const held = isRecord(value) ? value : {}
  return Object.fromEntries(options.map((option) => [option.key, typeof held[option.key] === 'boolean' ? (held[option.key] as boolean) : option.default]))
}

/** The words of a switch in the given language (`de`, `de-AT`), else the English, else its key. */
export function optionWord(option: ShareOption, language: string): string {
  const base = language.toLowerCase().split(/[-_]/)[0] ?? ''
  return option.words[language] ?? option.words[base] ?? option.words.en ?? option.key
}

function isLevel(value: unknown): value is ShareLevel {
  return typeof value === 'string' && (LEVELS as readonly string[]).includes(value)
}

/** The dialog's answer, checked: a different form (an older server, a proxy's page) is null, as an error is. */
export function readSharing(value: unknown): Sharing | null {
  if (!isRecord(value) || !isRecord(value.thing) || !Array.isArray(value.levels) || !Array.isArray(value.people)) return null
  const thing = value.thing
  if (typeof thing.kind !== 'string' || !isId(thing.id) || typeof thing.name !== 'string') return null
  const levels = value.levels.filter(isLevel)
  if (levels.length === 0) return null
  const options = (Array.isArray(value.options) ? value.options : []).map(readOption).filter((option): option is ShareOption => option !== null)
  const people: ShareRow[] = []
  for (const row of value.people) {
    if (!isRecord(row) || !isLevel(row.level)) continue
    const person = readPerson(row.person)
    if (person) people.push({ person, level: row.level, since: typeof row.since === 'string' ? row.since : null, options: readSwitches(row.options, options) })
  }
  const me = isRecord(value.me) ? value.me : {}
  const guest = isRecord(value.guest) ? value.guest : {}
  const link = isRecord(guest.link) ? guest.link : null
  return {
    thing: { kind: thing.kind, id: thing.id, name: thing.name },
    levels,
    default_level: isLevel(value.default_level) && levels.includes(value.default_level) ? value.default_level : levels.includes('read') ? 'read' : levels[0]!,
    options,
    owner: readPerson(value.owner),
    people,
    me: {
      id: isId(me.id) ? me.id : '',
      level: typeof me.level === 'string' ? me.level : null,
      operator: me.operator === true,
      // A server of 0.1.0 does not say: then the dialog offers no "Leave".
      may_leave: me.may_leave === true,
      leave_refused: typeof me.leave_refused === 'string' ? me.leave_refused : null,
    },
    guest: {
      offered: guest.offered === true,
      allowed: guest.allowed === true,
      link: link
        ? {
            url: typeof link.url === 'string' ? link.url : null,
            feed: typeof link.feed === 'string' ? link.feed : null,
            since: typeof link.since === 'string' ? link.since : null,
            expires_on: typeof link.expires_on === 'string' ? link.expires_on : null,
            readable: link.readable !== false,
            holds: link.holds !== false,
          }
        : null,
    },
  }
}

export function readPeople(value: unknown): SharePerson[] {
  if (!isRecord(value) || !Array.isArray(value.people)) return []
  return value.people.map(readPerson).filter((person): person is SharePerson => person !== null)
}

function sure(value: unknown): Sharing {
  const found = readSharing(value)
  if (!found) throw new Error('unknown')
  return found
}

/** The calls of the dialog. `base`: where the app mounts the routes (`/api/sharing`). */
export function makeShareApi(request: ShareRequest, base = '/api/sharing') {
  const at = (kind: string, id: number | string) => `${base}/${encodeURIComponent(kind)}/${encodeURIComponent(String(id))}`
  return {
    people: () => request<unknown>(`${base}/people`).then(readPeople),
    byAddress: (address: string) => request<unknown>(`${base}/people`, { query: { address } }).then(readPeople),
    sharing: (kind: string, id: number | string) => request<unknown>(at(kind, id)).then(sure),
    /** Shares or changes the level; `options` sets switches of the share as well (since 0.1.2), the others stay. */
    setLevel: (kind: string, id: number | string, person: number | string, level: ShareLevel, options?: Record<string, boolean>) =>
      request<unknown>(`${at(kind, id)}/people/${encodeURIComponent(String(person))}`, { method: 'PUT', body: options ? { level, options } : { level } }).then(sure),
    remove: (kind: string, id: number | string, person: number | string) =>
      request<unknown>(`${at(kind, id)}/people/${encodeURIComponent(String(person))}`, { method: 'DELETE' }).then(sure),
    leave: (kind: string, id: number | string, me: number | string) => request<unknown>(`${at(kind, id)}/people/${encodeURIComponent(String(me))}`, { method: 'DELETE' }).then(() => undefined),
    setLink: (kind: string, id: number | string, expiresOn: string | null) =>
      request<unknown>(`${at(kind, id)}/guest-link`, { method: 'PUT', body: { expires_on: expiresOn } }).then(sure),
    renewLink: (kind: string, id: number | string) => request<unknown>(`${at(kind, id)}/guest-link/renew`, { method: 'POST' }).then(sure),
    revokeLink: (kind: string, id: number | string) => request<unknown>(`${at(kind, id)}/guest-link`, { method: 'DELETE' }).then(sure),
  }
}
export type ShareApi = ReturnType<typeof makeShareApi>

/** Whether the typed text is an address (then the server is asked for the one account with it). */
export function looksLikeAddress(text: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text.trim())
}

function folded(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()
}

/** The people the search keeps: every word typed is found at the start of a word of the name (upper and lower case,
 * accents alike); an empty search keeps everybody. */
export function filterPeople(people: SharePerson[], search: string): SharePerson[] {
  const words = folded(search).split(/\s+/).filter(Boolean)
  if (words.length === 0 || looksLikeAddress(search)) return looksLikeAddress(search) ? [] : people
  return people.filter((person) => {
    const parts = folded(person.name).split(/[\s\-.'’]+/).filter(Boolean)
    return words.every((word) => parts.some((part) => part.startsWith(word)))
  })
}

/** The code of a refusal (the module's `{code}` in `detail` or on the error itself), else `unknown`. */
export function problemCode(error: unknown): string {
  if (isRecord(error)) {
    if (typeof error.code === 'string' && error.code) return error.code
    if (isRecord(error.detail) && typeof error.detail.code === 'string') return error.detail.code
    if (isRecord(error.body) && isRecord(error.body.detail) && typeof error.body.detail.code === 'string') return error.body.detail.code
  }
  return 'unknown'
}

export type ShareTexts = typeof de
export const SHARE_TEXTS: Record<'de' | 'en' | 'fr' | 'it', ShareTexts> = { de, en, fr, it }

/** The module's words in the kit's language (or the one given), with the operator's own words over them (ui 1.4.0). */
export function useShareTexts(language?: string): ShareTexts {
  const kitCode = useKitLanguage()
  return ownTexts('teilen', SHARE_TEXTS[language ? kitLanguageOf(language) : kitCode], language)
}

/** Fills `{name}`. */
export function fillShare(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? (values[key] ?? '') : whole))
}
