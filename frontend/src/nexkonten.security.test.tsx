// Vorlage nexkonten 1.5.1
// @vitest-environment jsdom
/**
 * Since 1.4.0: the module's boxes of "Sign-in and security" (``SecurityBoxes.tsx``) in the app: the second factor with
 * its codes, the passkeys (one window: name and password, then the browser), the signed-in devices, what still has
 * access. Copied
 * once by bauplaene/konten/tools/sync.py to ``frontend/src/nexkonten.security.test.tsx``; then the app's file. Fill in
 * the places marked APP. The calls are stand-ins; the app's own calls are its business (its API tests).
 */
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NexuiLanguage } from './vendor/nexui'
import { PasskeysBox, RemainingAccess, SecondFactorBoxes, SessionsBox, type SecurityAccount, type SecurityCalls } from './vendor/nexkonten/SecurityBoxes'
import type { Translate } from './vendor/nexkonten/SignInPage'
import { kontenVariables } from './vendor/nexkonten/konten'
import french from './vendor/nexkonten/konten.fr.json'
import german from './vendor/nexkonten/konten.de.json'
import english from './vendor/nexkonten/konten.en.json'
import { guessPasskeyName } from './vendor/nexkonten/webauthn'

// APP: the app's name, as its container is called.
const APP = 'nexpaper'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function leaves(tree: Record<string, unknown>, prefix = ''): Record<string, string> {
  const found: Record<string, string> = {}
  for (const [name, value] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${name}` : name
    if (typeof value === 'string') found[key] = value
    else Object.assign(found, leaves(value as Record<string, unknown>, key))
  }
  return found
}

/** A ``t`` as i18next fills: plural by ``count``, ``{{name}}`` from the values; a missing word throws. */
function translator(words: Record<string, unknown>): Translate {
  const all = leaves(words)
  const defaults: Record<string, unknown> = { ...kontenVariables(APP) }
  return (key, values = {}) => {
    const filled = { ...defaults, ...values }
    const count = typeof filled.count === 'number' ? filled.count : null
    const text = (count !== null ? all[`${key}_${count === 1 ? 'one' : 'other'}`] : undefined) ?? all[key]
    if (text === undefined) throw new Error(`missing words: ${key}`)
    return text.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => (name in filled ? String(filled[name]) : whole))
  }
}

const t = translator(german)

let root: Root
let box: HTMLDivElement
let create: ReturnType<typeof vi.fn>

beforeEach(() => {
  box = document.createElement('div')
  document.body.appendChild(box)
  root = createRoot(box)
  // A browser that can do passkeys: a secure context, the API, and a device that makes one.
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
  Object.defineProperty(window, 'PublicKeyCredential', { value: function PublicKeyCredential() {}, configurable: true })
  create = vi.fn(async () => ({
    id: 'cred',
    rawId: new Uint8Array([1, 2, 3]).buffer,
    type: 'public-key',
    response: { clientDataJSON: new Uint8Array([4]).buffer, attestationObject: new Uint8Array([5]).buffer, getTransports: () => ['internal'] },
    getClientExtensionResults: () => ({}),
    authenticatorAttachment: 'platform',
  }))
  Object.defineProperty(navigator, 'credentials', { value: { create, get: vi.fn() }, configurable: true })
})

afterEach(() => {
  act(() => root.unmount())
  box.remove()
  document.body.innerHTML = ''
})

function show(node: ReactNode): void {
  act(() => root.render(<NexuiLanguage language="de">{node}</NexuiLanguage>))
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
  })
}

async function click(element: Element | null | undefined): Promise<void> {
  if (!element) throw new Error('nothing to click')
  await act(async () => {
    ;(element as HTMLElement).click()
  })
}

function byTest(id: string): HTMLElement | null {
  return document.querySelector(`[data-testid="${id}"]`)
}

function button(text: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === text)
  if (!found) throw new Error(`no button "${text}"`)
  return found
}

async function type(id: string, value: string): Promise<void> {
  const field = byTest(id) as HTMLInputElement
  if (!field) throw new Error(`no field ${id}`)
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** A made-up authenticator key, four groups of four. */
const TOTP_KEY = ['AAAA', 'BBBB', 'CCCC', 'DDDD'].join('')

const OPTIONS = { challenge: 'AQID', rp: { name: APP, id: 'localhost' }, user: { id: 'BAUG', name: 'kim', displayName: 'Kim' }, pubKeyCredParams: [] }

function calls(change: Partial<SecurityCalls> = {}): SecurityCalls {
  return {
    totpWaiting: vi.fn(async () => null),
    totpBegin: vi.fn(async () => ({ secret: TOTP_KEY, qr_svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' })),
    totpConfirm: vi.fn(async () => ({ recovery_codes: ['aaaaa-bbbbb', 'ccccc-ddddd'] })),
    totpDisable: vi.fn(async () => undefined),
    recoveryCodes: vi.fn(async () => ({ recovery_codes: ['eeeee-fffff'] })),
    passkeys: vi.fn(async () => [{ uid: 'p1', name: 'iPhone', created_at: '2026-12-01T10:00:00Z', last_used_at: null }]),
    passkeyBegin: vi.fn(async () => ({ options: OPTIONS, token: 'step' })),
    passkeyFinish: vi.fn(async () => ({})),
    passkeyRemove: vi.fn(async () => undefined),
    sessions: vi.fn(async () => [
      { uid: 's1', label: 'Firefox auf Linux', current: true, created_at: '2026-12-05T08:00:00Z' },
      { uid: 's2', label: 'Safari auf dem iPhone', phone: true, created_at: '2026-12-04T08:00:00Z', last_seen_at: '2026-12-05T07:00:00Z', address: '192.0.2.7' },
    ]),
    endSession: vi.fn(async () => undefined),
    access: vi.fn(async () => []),
    disconnectAll: vi.fn(async () => undefined),
    accessSeen: vi.fn(async () => undefined),
    ...change,
  }
}

const ACCOUNT: SecurityAccount = {
  app: APP,
  name: 'kim',
  withPassword: true,
  totp: false,
  recoveryLeft: 0,
  passkeys: 1,
  passkeysAllowed: true,
  passkeysCanAdd: true,
  operator: false,
}

const problem = () => 'kaputt'

describe('the passkeys (konten 1.4.0)', () => {
  it('adds one in one window: the name from the device, the current password, then the browser', async () => {
    const own = calls()
    const changed = vi.fn()
    show(<PasskeysBox t={t} problem={problem} account={ACCOUNT} calls={own} onChanged={changed} />)
    await settle()
    expect(byTest('passkeys')?.textContent).toContain('iPhone')
    await click(button(t('account.passkeyAdd')))
    const dialog = byTest('passkey-add-dialog') as HTMLElement
    expect(dialog.textContent).toContain(t('account.passkeyHow'))
    expect(dialog.textContent).toContain(t('account.password'))
    expect((byTest('passkey-name') as HTMLInputElement).value).toBe(guessPasskeyName())
    // Without the password the button waits.
    const confirm = () => [...dialog.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === t('account.passkeyAdd')) as HTMLButtonElement
    expect(confirm().disabled).toBe(true)
    await type('own-password', 'geheim-und-lang')
    await type('passkey-name', 'Laptop')
    expect(confirm().disabled).toBe(false)
    await click(confirm())
    await settle()
    expect(own.passkeyBegin).toHaveBeenCalledWith('geheim-und-lang')
    expect(create).toHaveBeenCalledTimes(1)
    expect(own.passkeyFinish).toHaveBeenCalledWith({ options: OPTIONS, token: 'step' }, expect.objectContaining({ id: 'cred', type: 'public-key' }), 'Laptop', 'geheim-und-lang')
    expect(byTest('passkey-add-dialog')).toBeNull()
    expect(changed).toHaveBeenCalled()
  })

  it('closes quietly when the person closes the browser\'s dialog, and says so when the device has one already', async () => {
    const own = calls()
    show(<PasskeysBox t={t} problem={problem} account={ACCOUNT} calls={own} onChanged={() => undefined} />)
    await settle()
    create.mockRejectedValueOnce(Object.assign(new Error('closed'), { name: 'NotAllowedError' }))
    await click(button(t('account.passkeyAdd')))
    await type('own-password', 'geheim-und-lang')
    await click([...(byTest('passkey-add-dialog') as HTMLElement).querySelectorAll('button')].find((entry) => entry.textContent?.trim() === t('account.passkeyAdd')))
    await settle()
    expect(byTest('passkey-add-dialog')).toBeNull()
    expect(own.passkeyFinish).not.toHaveBeenCalled()

    create.mockRejectedValueOnce(Object.assign(new Error('known'), { name: 'InvalidStateError' }))
    await click(button(t('account.passkeyAdd')))
    await type('own-password', 'geheim-und-lang')
    await click([...(byTest('passkey-add-dialog') as HTMLElement).querySelectorAll('button')].find((entry) => entry.textContent?.trim() === t('account.passkeyAdd')))
    await settle()
    expect(byTest('passkey-add-dialog')?.textContent).toContain(t('account.passkeyOnDevice'))
  })

  it('asks an account without a password for no password, with the line of the fresh sign-in', async () => {
    show(<PasskeysBox t={t} problem={problem} account={{ ...ACCOUNT, withPassword: false }} calls={calls()} onChanged={() => undefined} />)
    await settle()
    await click(button(t('account.passkeyAdd')))
    expect(byTest('own-password')).toBeNull()
    expect(byTest('passkey-add-dialog')?.textContent).toContain(t('account.confirmFresh'))
  })

  it('shows the codes a first passkey brings, and loads the account again only after "I have them"', async () => {
    const own = calls({ passkeys: vi.fn(async () => []), passkeyFinish: vi.fn(async () => ({ recovery_codes: ['ggggg-hhhhh'] })) })
    const changed = vi.fn()
    show(<PasskeysBox t={t} problem={problem} account={{ ...ACCOUNT, passkeys: 0 }} calls={own} onChanged={changed} />)
    await settle()
    await click(button(t('account.passkeyAdd')))
    await type('own-password', 'geheim-und-lang')
    await click([...(byTest('passkey-add-dialog') as HTMLElement).querySelectorAll('button')].find((entry) => entry.textContent?.trim() === t('account.passkeyAdd')))
    await settle()
    expect(byTest('recovery-codes')?.textContent).toContain('ggggg-hhhhh')
    expect(changed).not.toHaveBeenCalled()
    await click(byTest('recovery-codes-done'))
    expect(byTest('recovery-codes')).toBeNull()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it("writes the dates the app's way where it hands one in", async () => {
    show(<PasskeysBox t={t} problem={problem} account={ACCOUNT} calls={calls()} onChanged={() => undefined} day={() => 'am Tag X'} when={() => 'um Zeit Y'} />)
    await settle()
    expect(byTest('passkeys')?.textContent).toContain('am Tag X')
  })

  it('keeps the only passkey while the operator requires a second factor and there is no app', async () => {
    show(<PasskeysBox t={t} problem={problem} account={{ ...ACCOUNT, factorRequired: true }} calls={calls()} onChanged={() => undefined} />)
    await settle()
    expect(byTest('passkey-remove')).toBeNull()
    expect(byTest('passkey-last')?.textContent).toBe(t('account.factorLast'))
  })

  it('removes one with the current password', async () => {
    const own = calls()
    show(<PasskeysBox t={t} problem={problem} account={ACCOUNT} calls={own} onChanged={() => undefined} />)
    await settle()
    await click(byTest('passkey-remove'))
    expect(byTest('passkey-remove-dialog')?.textContent).toContain(t('account.passkeyRemoveText'))
    await type('own-password', 'geheim-und-lang')
    await click([...(byTest('passkey-remove-dialog') as HTMLElement).querySelectorAll('button')].find((entry) => entry.textContent?.trim() === t('account.passkeyRemove')))
    await settle()
    expect(own.passkeyRemove).toHaveBeenCalledWith('p1', 'geheim-und-lang')
  })
})

describe('the second factor (konten 1.4.0)', () => {
  it('sets up the app: code and password, then the codes once, and loads the account again only after "I have them"', async () => {
    const own = calls()
    const changed = vi.fn()
    show(<SecondFactorBoxes t={t} problem={problem} account={ACCOUNT} calls={own} onChanged={changed} />)
    await settle()
    expect(byTest('second-factor-state')?.textContent).toBe(t('account.stateOff'))
    await click(byTest('totp-setup'))
    expect(byTest('totp-secret')?.textContent).toBe('AAAA BBBB CCCC DDDD')
    await type('totp-code', '123456')
    await type('own-password', 'geheim-und-lang')
    await click(byTest('totp-confirm'))
    await settle()
    expect(own.totpConfirm).toHaveBeenCalledWith('123456', 'geheim-und-lang')
    expect(byTest('recovery-codes')?.textContent).toContain('aaaaa-bbbbb')
    expect(byTest('second-factor-state')?.textContent).toBe(t('account.stateOn'))
    expect(changed).not.toHaveBeenCalled()
    await click(byTest('recovery-codes-done'))
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('gives an account with a passkey only its codes too, and new ones', async () => {
    show(<SecondFactorBoxes t={t} problem={problem} account={{ ...ACCOUNT, passkeys: 0, recoveryLeft: 0 }} calls={calls()} onChanged={() => undefined} />)
    await settle()
    expect(byTest('recovery-part')).toBeNull()
    act(() => root.unmount())
    root = createRoot(box)

    const own = calls()
    show(<SecondFactorBoxes t={t} problem={problem} account={{ ...ACCOUNT, passkeys: 1, recoveryLeft: 9 }} calls={own} onChanged={() => undefined} />)
    await settle()
    expect(byTest('recovery-part')?.textContent).toContain(t('account.recoveryLeft', { count: 9 }))
    await click(byTest('recovery-codes-new'))
    await type('own-password', 'geheim-und-lang')
    await click([...(byTest('recovery-codes-dialog') as HTMLElement).querySelectorAll('button')].find((entry) => entry.textContent?.trim() === t('account.recoveryCodesNew')))
    await settle()
    expect(own.recoveryCodes).toHaveBeenCalledWith('geheim-und-lang')
    expect(byTest('recovery-codes')?.textContent).toContain('eeeee-fffff')
  })

  it('keeps the last factor while the operator requires one', async () => {
    show(<SecondFactorBoxes t={t} problem={problem} account={{ ...ACCOUNT, totp: true, factorRequired: true, passkeys: 0, recoveryLeft: 8 }} calls={calls()} onChanged={() => undefined} />)
    await settle()
    expect(byTest('totp-remove')).toBeNull()
    expect(byTest('totp-last')?.textContent).toBe(t('account.factorLast'))
  })

  it('says a provider\'s account has its second factor there', async () => {
    show(<SecondFactorBoxes t={t} problem={problem} account={{ ...ACCOUNT, withPassword: false }} calls={calls()} onChanged={() => undefined} />)
    await settle()
    expect(byTest('second-factor')?.textContent).toContain(t('account.factorAtProvider'))
    expect(byTest('totp-setup')).toBeNull()
  })

  it('points an account without a password to a passkey where the operator requires a factor of it', async () => {
    show(<SecondFactorBoxes t={t} problem={problem} account={{ ...ACCOUNT, withPassword: false, passkeys: 0, factorState: 'required', factorRequired: true }} calls={calls()} onChanged={() => undefined} />)
    await settle()
    expect(byTest('factor-at-provider')?.textContent).toBe(t('account.factorPasskeyHere'))
    expect(byTest('totp-setup')).toBeNull()
  })

  it('lets an account without a password turn off an app it has from before, with a fresh sign-in', async () => {
    const own = calls()
    show(<SecondFactorBoxes t={t} problem={problem} account={{ ...ACCOUNT, withPassword: false, totp: true, recoveryLeft: 5 }} calls={own} onChanged={() => undefined} />)
    await settle()
    expect(byTest('second-factor')?.textContent).not.toContain(t('account.factorAtProvider'))
    await click(byTest('totp-remove'))
    const dialog = byTest('totp-remove-dialog') as HTMLElement
    expect(dialog.textContent).toContain(t('account.confirmFresh'))
    await click([...dialog.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === t('account.totpRemove')))
    await settle()
    expect(own.totpDisable).toHaveBeenCalledWith('')
  })
})

describe('a fresh sign-in for an account without a password (konten 1.5.0)', () => {
  const WITHOUT: SecurityAccount = { ...ACCOUNT, withPassword: false, totp: true, recoveryLeft: 5 }
  const refused = () => Promise.reject(new Error('fresh'))
  /** The app's reading of a refusal: only this one is about the sign-in. */
  const ways = (go: () => void) => (error: unknown) => (error instanceof Error && error.message === 'fresh' ? [{ key: 'sso', label: 'Mit Beispiel anmelden', go }] : [])

  async function confirm(id: string, name: string): Promise<HTMLElement> {
    const dialog = byTest(id) as HTMLElement
    await click([...dialog.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === t(name)))
    await settle()
    return byTest(id) as HTMLElement
  }

  /** The dialog after the refusal: the sentence once, and the button that leads to the provider. */
  async function leads(dialog: HTMLElement, go: ReturnType<typeof vi.fn>): Promise<void> {
    expect(dialog.querySelectorAll('[role="alert"]').length).toBe(1)
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('kaputt')
    expect(go).not.toHaveBeenCalled()
    await click(dialog.querySelector('[data-testid="sign-in-again"] button'))
    expect(go).toHaveBeenCalledTimes(1)
  }

  it('offers the provider where turning off the app or new codes are refused', async () => {
    for (const [open, id, name, call] of [
      ['totp-remove', 'totp-remove-dialog', 'account.totpRemove', 'totpDisable'],
      ['recovery-codes-new', 'recovery-codes-dialog', 'account.recoveryCodesNew', 'recoveryCodes'],
    ] as const) {
      const go = vi.fn()
      show(<SecondFactorBoxes key={id} t={t} problem={problem} account={WITHOUT} calls={calls({ [call]: vi.fn(refused) })} onChanged={() => undefined} signInAgain={ways(go)} />)
      await settle()
      await click(byTest(open))
      expect(byTest('sign-in-again')).toBeNull()
      await leads(await confirm(id, name), go)
    }
  })

  it('asks for no password where the account has none (konten 1.5.1)', async () => {
    for (const [open, id, text] of [
      ['totp-remove', 'totp-remove-dialog', 'account.totpRemoveText'],
      ['recovery-codes-new', 'recovery-codes-dialog', 'account.recoveryCodesNewText'],
    ] as const) {
      for (const withPassword of [false, true]) {
        show(<SecondFactorBoxes key={`${id}-${withPassword}`} t={t} problem={problem} account={{ ...WITHOUT, withPassword }} calls={calls()} onChanged={() => undefined} />)
        await settle()
        await click(byTest(open))
        const said = byTest(id)?.textContent
        expect(said).toContain(t(withPassword ? text : `${text}Fresh`))
        if (!withPassword) expect(said).not.toContain(t(text))
        expect(byTest('own-password') !== null).toBe(withPassword)
      }
    }
  })

  it('offers it where adding or removing a passkey is refused', async () => {
    const adding = vi.fn()
    show(<PasskeysBox key="add" t={t} problem={problem} account={WITHOUT} calls={calls({ passkeyBegin: vi.fn(refused) })} onChanged={() => undefined} signInAgain={ways(adding)} />)
    await settle()
    await click(button(t('account.passkeyAdd')))
    await leads(await confirm('passkey-add-dialog', 'account.passkeyAdd'), adding)

    const removing = vi.fn()
    show(<PasskeysBox key="remove" t={t} problem={problem} account={WITHOUT} calls={calls({ passkeyRemove: vi.fn(refused) })} onChanged={() => undefined} signInAgain={ways(removing)} />)
    await settle()
    await click(byTest('passkey-remove'))
    await leads(await confirm('passkey-remove-dialog', 'account.passkeyRemove'), removing)
  })

  it('offers nothing where the refusal is about something else, the account has a password, or the app names no way', async () => {
    const other = vi.fn(() => Promise.reject(new Error('other')))
    for (const [key, account, call, again] of [
      ['other', WITHOUT, other, ways(() => undefined)],
      ['password', { ...WITHOUT, withPassword: true }, vi.fn(refused), ways(() => undefined)],
      ['none', WITHOUT, vi.fn(refused), undefined],
    ] as const) {
      show(<SecondFactorBoxes key={key} t={t} problem={problem} account={account} calls={calls({ recoveryCodes: call })} onChanged={() => undefined} signInAgain={again} />)
      await settle()
      await click(byTest('recovery-codes-new'))
      if (account.withPassword) await type('own-password', 'geheim-und-lang')
      const dialog = await confirm('recovery-codes-dialog', 'account.recoveryCodesNew')
      expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('kaputt')
      expect(byTest('sign-in-again')).toBeNull()
    }
  })
})

describe('the signed-in devices (konten 1.4.0)', () => {
  it('marks this browser and signs another out alone', async () => {
    const own = calls()
    show(<SessionsBox t={t} problem={problem} calls={own} onEverywhere={async () => undefined} />)
    await settle()
    expect(byTest('sessions')?.textContent).toContain(t('account.sessionThis'))
    expect(document.querySelectorAll('[data-testid="session-sign-out"]').length).toBe(1)
    expect(byTest('sessions')?.textContent).toContain('192.0.2.7')
    await click(byTest('session-sign-out'))
    expect(own.endSession).toHaveBeenCalledWith('s2')
  })

  it('asks before "Sign out everywhere else", and keeps the button grey while this browser is the only one', async () => {
    const everywhere = vi.fn(async () => undefined)
    show(<SessionsBox t={t} problem={problem} calls={calls()} onEverywhere={everywhere} when={() => 'um Zeit Y'} />)
    await settle()
    expect(byTest('sessions')?.textContent).toContain('um Zeit Y')
    await click(byTest('sign-out-everywhere'))
    expect(everywhere).not.toHaveBeenCalled()
    const dialog = byTest('sign-out-everywhere-dialog') as HTMLElement
    expect(dialog.textContent).toContain(t('account.signOutEverywhereText'))
    await click([...dialog.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === t('account.signOutEverywhere')))
    await settle()
    expect(everywhere).toHaveBeenCalledTimes(1)
    expect(byTest('sign-out-everywhere-dialog')).toBeNull()

    act(() => root.unmount())
    root = createRoot(box)
    show(<SessionsBox t={t} problem={problem} calls={calls({ sessions: vi.fn(async () => [{ uid: 's1', label: 'Firefox', current: true, created_at: '2026-12-05T08:00:00Z' }]) })} onEverywhere={everywhere} />)
    await settle()
    expect((byTest('sign-out-everywhere') as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('what still has access (konten 1.4.0)', () => {
  it('says nothing with nothing left, and the operator\'s link only where it is so', async () => {
    show(<RemainingAccess t={t} problem={problem} calls={calls()} onDone={() => undefined} />)
    await settle()
    expect(byTest('remaining-access')).toBeNull()

    act(() => root.unmount())
    root = createRoot(box)
    show(<RemainingAccess t={t} problem={problem} calls={calls()} onDone={() => undefined} byOperator />)
    await settle()
    expect(byTest('remaining-access')?.textContent).toContain(t('account.resetByOperator'))
  })
})

describe('the words of the boxes (konten 1.4.0)', () => {
  it('are there in every language of the module', () => {
    const used = [
      'account.totpCode', 'account.totpConfirm', 'account.totpQr', 'account.totpPasswordHint', 'account.totpRemoveText', 'account.totpRemoveTextFresh', 'account.factorAtProvider', 'account.factorPasskeyHere', 'account.factorLast',
      'account.recoveryCodesTitle', 'account.recoveryCodesLead', 'account.recoveryCodesDownload', 'account.recoveryCodesDone', 'account.recoveryCodesLow', 'account.recoveryCodesNewText', 'account.recoveryCodesNewTextFresh',
      'account.passkeyHow', 'account.passkeyRemoveText', 'account.passkeyNever', 'account.passkeysUnavailable', 'account.passkeyOnDevice', 'account.remainingAccessSeen',
      'account.signOutEverywhereText',
    ]
    for (const words of [german, english, french]) {
      const say = translator(words)
      for (const key of used) expect(say(key).length).toBeGreaterThan(0)
      expect(say('account.passkeyMeta', { since: 'a', used: 'b' })).toMatch(/a.*b/)
      expect(say('account.passkeyRemoveNamed', { name: 'iPhone' })).toContain('iPhone')
    }
  })
})
