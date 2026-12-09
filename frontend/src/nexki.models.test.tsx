// Vorlage nexki 0.2.0
// @vitest-environment jsdom
/**
 * Since 0.2.0, the parts of K26 to K28 in the app: the card "Modell je Aufgabe" under Server › KI-Anbieter, the card
 * "Preise je Modell" (where the app puts it), the fixed way "Einer für alle" and Mein Konto › KI without "KI für mich". Each part comes only where the
 * operator view or the state says so: an app of 0.1 shows what it showed. Copied once by bauplaene/ki/tools/sync.py to
 * `frontend/src/nexki.models.test.tsx`; then the app's file. It runs against the module's parts alone (the routes are
 * stood in for), so it is green in every app; an app with purposes may put its own in APP.
 */
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { NexuiLanguage } from './vendor/nexui'
import { AiAccountArea, AiPricesCard, AiProviderArea, KI_TEXTS, fillKi, type AiOperatorView, type AiPricesView, type AiPurposesView, type AiRequest, type AiState } from './vendor/nexki'

// APP: the app's name as the texts show it, and where it mounts the module's routes.
const APP = 'nexpaper'
const SERVER = '/api/v1/server/ai'
const ME = '/api/v1/me/ai'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Call = { path: string; method: string; body: unknown }

let root: Root
let box: HTMLDivElement
let calls: Call[]
let view: AiOperatorView
let purposes: AiPurposesView
let prices: AiPricesView
let state: AiState
let listed: boolean
let failing: boolean
let refuse: Record<string, unknown> | null

function freshView(): AiOperatorView {
  return {
    enabled: true,
    mode: 'shared',
    modes: ['shared'],
    api: 'openai',
    url: 'https://ai.example.com/v1/',
    model: 'plain',
    key_set: true,
    complete: true,
    hosts: [],
    per_minute: 20,
    per_day: 0,
    server_day: 0,
    used_today: 0,
    messages_url: 'https://api.example.com/v1/',
    fixed_mode: 'shared',
    purposes: true,
    prices: true,
  }
}

function freshPurposes(): AiPurposesView {
  return {
    complete: true,
    model: 'plain',
    purposes: [
      { id: 'sort', words: { de: 'Einordnen', en: 'Sort' }, default: 'small', chosen: '', model: 'small', gone: '' },
      { id: 'write', words: { de: 'Schreiben', en: 'Write' }, default: 'plain', chosen: 'old', model: 'plain', gone: 'old' },
    ],
  }
}

function freshPrices(): AiPricesView {
  return {
    local: false,
    models: [
      { model: 'small', input: 1, output: 5, own: false, works: true, missing: false, purposes: ['sort'] },
      { model: 'plain', input: null, output: null, own: false, works: false, missing: true, purposes: ['write'] },
    ],
  }
}

const request: AiRequest = async <T,>(path: string, init: { method?: string; body?: unknown } = {}) => {
  const method = init.method ?? 'GET'
  calls.push({ path, method, body: init.body })
  if (refuse && method !== 'GET') {
    const detail = refuse
    refuse = null
    throw Object.assign(new Error('refused'), { detail })
  }
  if (path === SERVER && method === 'PUT') {
    view = { ...view, ...(init.body as Partial<AiOperatorView>) }
    return view as T
  }
  if (path === SERVER) return view as T
  if (path === `${SERVER}/models`) {
    if (!listed) throw Object.assign(new Error('refused'), { detail: { code: 'ai_no_list' } })
    if (failing) throw Object.assign(new Error('refused'), { detail: { code: 'ai_unreachable' } })
    return [{ id: 'small', name: '' }, { id: 'large', name: 'Large' }] as T
  }
  if (path === `${SERVER}/purposes` && method === 'PUT') {
    const [id, model] = Object.entries((init.body as { models: Record<string, string | null> }).models)[0]!
    purposes = { ...purposes, purposes: purposes.purposes.map((one) => (one.id === id ? { ...one, chosen: model ?? '', model: model || one.default, gone: '' } : one)) }
    return purposes as T
  }
  if (path === `${SERVER}/purposes`) return purposes as T
  if (path === `${SERVER}/prices` && method === 'PUT') {
    const [model, price] = Object.entries((init.body as { prices: Record<string, { input: string; output: string } | null> }).prices)[0]!
    prices = {
      ...prices,
      models: prices.models.map((one) =>
        one.model !== model ? one : price ? { ...one, input: Number(price.input.replace(',', '.')), output: Number(price.output.replace(',', '.')), own: true, missing: false } : { ...one, own: false },
      ),
    }
    return prices as T
  }
  if (path === `${SERVER}/prices`) return prices as T
  if (path === ME) return state as T
  if (path === `${ME}/events`) return [] as T
  throw new Error(`unexpected ${method} ${path}`)
}

function show(node: ReactNode, language = 'de'): void {
  act(() => root.render(<NexuiLanguage language={language}>{node}</NexuiLanguage>))
}

async function settle(): Promise<void> {
  await act(async () => await new Promise((resolve) => setTimeout(resolve, 0)))
}

function click(element: Element | null | undefined): void {
  expect(element).toBeTruthy()
  act(() => (element as HTMLElement).click())
}

function type(element: Element | null | undefined, value: string): void {
  const input = element as HTMLInputElement
  expect(input).toBeTruthy()
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function pick(element: Element | null | undefined, value: string): void {
  const select = element as HTMLSelectElement
  expect(select).toBeTruthy()
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
  act(() => {
    setter.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

const find = (id: string) => box.querySelector(`[data-testid="${id}"]`)
const puts = (path: string) => calls.filter((call) => call.method === 'PUT' && call.path === path).map((call) => call.body)

beforeEach(() => {
  box = document.createElement('div')
  document.body.appendChild(box)
  root = createRoot(box)
  calls = []
  view = freshView()
  purposes = freshPurposes()
  prices = freshPrices()
  state = { available: true, reason: null, enabled: true, allowed: true, mine: true, mode: 'shared', api: 'openai', model: 'plain', local: false, to: 'ai.example.com', switch: false }
  listed = true
  failing = false
  refuse = null
})

afterEach(() => {
  act(() => root.unmount())
  box.remove()
})

describe('Server › KI-Anbieter since 0.2.0', () => {
  it('the cards come where the operator view says so, in their order', async () => {
    show(<AiProviderArea request={request} app={APP} base={SERVER} />)
    await settle()
    const cards = [...box.querySelectorAll('[data-card]')].map((card) => card.getAttribute('data-card'))
    expect(cards).toEqual(['ai-service', 'ai-purposes', 'ai-who', 'ai-limits'])
    act(() => root.unmount())
    root = createRoot(box)
    view = { ...freshView(), modes: ['shared', 'own'], fixed_mode: undefined, purposes: undefined, prices: undefined }
    calls = []
    show(<AiProviderArea request={request} app={APP} base={SERVER} />)
    await settle()
    expect([...box.querySelectorAll('[data-card]')].map((card) => card.getAttribute('data-card'))).toEqual(['ai-service', 'ai-who', 'ai-limits'])
    expect(calls.map((call) => call.path)).toEqual([SERVER])
  })

  it('a model per purpose: default, chosen from the list, back to the default; a gone model is told', async () => {
    show(<AiProviderArea request={request} app={APP} base={SERVER} />)
    await settle()
    expect(find('ki-purposes-gone-write')?.textContent).toBe(fillKi(KI_TEXTS.de.purposes.gone, { model: 'old', purpose: 'Schreiben' }))
    expect(find('ki-purposes-sort')?.textContent).toContain(fillKi(KI_TEXTS.de.purposes.byDefault, { model: 'small' }))
    // K42: a complete service shows its models by itself.
    expect(calls.find((call) => call.path === `${SERVER}/models`)).toEqual({ path: `${SERVER}/models`, method: 'POST', body: {} })
    expect(find('ki-purposes-load')).toBeNull()
    expect(find('ki-purposes-sort')?.textContent).toContain('Large')
    pick(find('ki-purposes-sort'), 'large')
    await settle()
    pick(find('ki-purposes-write'), '')
    await settle()
    expect(puts(`${SERVER}/purposes`)).toEqual([{ models: { sort: 'large' } }, { models: { write: null } }])
    expect(find('ki-purposes-gone-write')).toBeNull()
  })

  it('without a list of models the name is typed', async () => {
    listed = false
    show(<AiProviderArea request={request} app={APP} base={SERVER} purposesText="APP words" />, 'en')
    await settle()
    expect(find('ki-card-purposes')?.textContent).toContain('APP words')
    expect(find('ki-purposes-problem')?.textContent).toContain(KI_TEXTS.en.errors.ai_no_list)
    type(find('ki-purposes-sort'), 'tiny')
    click(find('ki-purposes-sort-save'))
    await settle()
    expect(puts(`${SERVER}/purposes`)).toEqual([{ models: { sort: 'tiny' } }])
  })

  it('asking the models by itself fails quietly; "Modelle laden" stays and tells it (K42)', async () => {
    failing = true
    show(<AiProviderArea request={request} app={APP} base={SERVER} />)
    await settle()
    expect(calls.some((call) => call.path === `${SERVER}/models`)).toBe(true)
    expect(find('ki-purposes-problem')).toBeNull()
    click(find('ki-purposes-load'))
    await settle()
    expect(find('ki-purposes-problem')).not.toBeNull()
  })

  it('a service not complete yet asks no models; "Modelle laden" waits for it', async () => {
    view = { ...freshView(), complete: false, model: '' }
    purposes = { ...freshPurposes(), complete: false }
    show(<AiProviderArea request={request} app={APP} base={SERVER} />)
    await settle()
    expect(calls.some((call) => call.path === `${SERVER}/models`)).toBe(false)
    expect((find('ki-purposes-load') as HTMLButtonElement).disabled).toBe(true)
  })

  it('the model of a known host is filled in and said what it is for (K41)', async () => {
    view = { ...freshView(), url: 'https://api.example.com/v1/', model: '', complete: false, enabled: false, suggested: { 'api.example.com': 'small' } }
    purposes = { ...freshPurposes(), complete: false }
    show(<AiProviderArea request={request} app={APP} base={SERVER} />)
    await settle()
    expect((find('ki-operator-service-model') as HTMLInputElement).value).toBe('small')
    expect(find('ki-card-service')?.textContent).toContain(fillKi(KI_TEXTS.de.service.modelHint, { app: APP }))
    // Not complete: nothing to switch on yet.
    expect(find('ki-operator-off')).toBeNull()
    click(find('ki-operator-service-save'))
    await settle()
    expect(puts(SERVER)).toEqual([{ model: 'small' }])
    // A tile of another host takes the suggestion away again.
    click(find('ki-operator-service-tile-ollama'))
    expect((find('ki-operator-service-model') as HTMLInputElement).value).toBe('')
  })

  it('a service set up while the AI is off says so, and switches it on (K43)', async () => {
    view = { ...freshView(), enabled: false }
    show(<AiProviderArea request={request} app={APP} base={SERVER} />, 'en')
    await settle()
    expect(find('ki-operator-off')?.textContent).toContain(KI_TEXTS.en.service.off)
    click(find('ki-operator-turn-on'))
    await settle()
    expect(puts(SERVER)).toEqual([{ enabled: true }])
    expect(find('ki-operator-off')).toBeNull()
  })

  it('prices: a missing one is told, typed with a comma, reset to the works', async () => {
    show(<AiPricesCard request={request} app={APP} base={SERVER} strict />)
    await settle()
    const missing = find('ki-prices-missing')?.textContent ?? ''
    expect(missing).toContain(fillKi(KI_TEXTS.de.prices.missing, { model: 'plain' }))
    expect(missing).toContain(KI_TEXTS.de.prices.missingStrict)
    expect((find('ki-prices-small-input') as HTMLInputElement).value).toBe('1')
    type(find('ki-prices-plain-input'), '0,5')
    type(find('ki-prices-plain-output'), '2')
    click(find('ki-prices-plain-save'))
    await settle()
    expect(find('ki-prices-missing')).toBeNull()
    type(find('ki-prices-small-input'), '2')
    click(find('ki-prices-small-save'))
    await settle()
    click(find('ki-prices-small-reset'))
    await settle()
    expect(puts(`${SERVER}/prices`)).toEqual([{ prices: { plain: { input: '0,5', output: '2' } } }, { prices: { small: { input: '2', output: '5' } } }, { prices: { small: null } }])
  })

  it('a wrong price is refused in words; in the own network there is nothing to type', async () => {
    show(<AiPricesCard request={request} app={APP} base={SERVER} />, 'en')
    await settle()
    refuse = { code: 'ai_price_invalid' }
    click(find('ki-prices-small-save'))
    await settle()
    expect(find('ki-prices-problem')?.textContent).toBe(KI_TEXTS.en.errors.ai_price_invalid)
    act(() => root.unmount())
    root = createRoot(box)
    prices = { ...freshPrices(), local: true }
    show(<AiPricesCard request={request} app={APP} base={SERVER} />)
    await settle()
    expect(find('ki-prices-local')).toBeTruthy()
    expect(find('ki-prices-small-input')).toBeNull()
    expect(find('ki-prices-missing')).toBeNull()
  })

  it('the fixed way: no choice of the way, no hosts, the sentence that all use the server', async () => {
    show(<AiProviderArea request={request} app={APP} base={SERVER} />)
    await settle()
    expect(find('ki-operator-mode')).toBeNull()
    expect(find('ki-operator-hosts')).toBeNull()
    expect(find('ki-operator-per-account')?.textContent).toBe(fillKi(KI_TEXTS.de.who.fixed, { app: APP }))
  })
})

describe('Mein Konto › KI since 0.2.0', () => {
  it('without a switch of the person no "KI für mich", the state stays', async () => {
    show(<AiAccountArea request={request} app={APP} base={ME} />)
    await settle()
    expect(find('ki-me-mine')).toBeNull()
    expect(find('ki-me-state')).toBeTruthy()
    expect(find('ki-card-own')).toBeNull()
    act(() => root.unmount())
    root = createRoot(box)
    state = { ...state, switch: undefined }
    show(<AiAccountArea request={request} app={APP} base={ME} />)
    await settle()
    expect(find('ki-me-mine')).toBeTruthy()
  })
})
