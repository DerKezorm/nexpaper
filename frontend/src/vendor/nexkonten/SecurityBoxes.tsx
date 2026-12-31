/**
 * Since 1.4.0: the boxes of "Sign-in and security" (plan "Einstellungen", ``PAGES.security``), the same in every app.
 * Before, six apps had one copy of ``SecurityBoxes.tsx`` and nexdiary, nexpaper, nexmail each their own; the passkey
 * dialog asked in one window in some apps and in two in nexmail. Built from the ui kit only, words from ``account.*``:
 *
 * - ``SecondFactorBoxes``: the authenticator app (QR code, key to type, code and password; a setup that waits comes
 *   back after a reload), "On"/"Off" beside the heading, turning it off; then the recovery codes, how many are left,
 *   new ones. Codes are shown once, to copy or save as a file. While the operator requires a second factor, the last
 *   one cannot be turned off (``factorRequired``, ``passkeys``).
 * - ``PasskeysBox``: the own passkeys with when they were added and last used; "Add a passkey" in ONE window (name,
 *   prefilled from the device, and the password, or the line that a fresh sign-in at the provider confirms),
 *   then the browser asks; removing with the password. Where the server cannot add one, ``PasskeyAddition`` says what
 *   is missing; where the browser cannot, a line says so. A first passkey that brings recovery codes shows them.
 * - ``SessionsBox``: "Signed-in devices" with symbol, time and address, this browser marked, each signed out alone,
 *   "Sign out everywhere else" asked once more; room for rows of the app's own.
 * - ``RemainingAccess``: after a password set through a link, what still has access, "Disconnect all".
 * - ``SecondFactorOffNotice``: the emergency switch ``<APP>_SECOND_FACTOR_OFF`` is down.
 *
 * The app hands in its calls (``SecurityCalls``: its routes stay its own), its error words (``problem``), where it
 * wants them its own dates (``when``, ``day``) and what to do after a change (``onChanged``: load the account again;
 * after codes only once they are put away). Since 1.5.0 also where an account without a password signs in again after
 * its change was refused for want of a fresh sign-in (``signInAgain``). Needs the ui kit 1.6.0 or later
 * (``useNexuiTexts().cancel``).
 * Copied unchanged into frontend/src/vendor/nexkonten/ by bauplaene/konten/tools/sync.py; changed only there.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'

import { Badge, Box, Button, Buttons, ConfirmDialog, Field, Notice, Row, Rows, formatDay, formatMoment, useKitLanguage, useNexuiTexts } from '../nexui'
import { PasskeyAddition } from './AccountCards'
import { BUTTONS, CODE_DIGITS, FIELDS, PAGES, SECOND_FACTOR_STATE, buttonSize, confirmLine, type ButtonName } from './konten'
import type { Translate } from './SignInPage'
import { PasskeyStop, createPasskey, guessPasskeyName, passkeysSupported } from './webauthn'

/** Below this many recovery codes the account is told to make new ones. */
export const LOW_RECOVERY_CODES = 3

/** The longest name of a passkey (``passkeys.finish_register`` cuts at 100 as well). */
export const PASSKEY_NAME_MAX = 100

/** A setup of the authenticator app that waits for its first code (``factor.begin_totp``, ``factor.pending_setup``). */
export interface Enrolment {
  secret: string
  qr_svg: string
  uri?: string
  expires_at?: string | null
}

export interface PasskeyRow {
  uid: string
  name: string
  created_at: string
  last_used_at?: string | null
}

export interface SessionRow {
  uid: string
  label: string
  /** A paired app (iPhone, iPad, Mac) rather than a browser. */
  device?: boolean
  /** A browser on a phone (``device_kind``/the user agent): the phone symbol too. */
  phone?: boolean
  current?: boolean
  created_at: string
  last_seen_at?: string | null
  /** Where it signed in from (the network address), shown after the time. */
  address?: string | null
}

export interface AccessRow {
  kind: string
  id: string | number
  label: string
}

/** What the server answers when a step made recovery codes (the first second factor, a first passkey, new codes). */
export interface MadeCodes {
  recovery_codes?: string[] | null
}

/** The app's calls; the routes stay the app's. ``totpWaiting`` is left out by an app that keeps no waiting setup. */
export interface SecurityCalls {
  totpWaiting?: () => Promise<Enrolment | null>
  totpBegin: () => Promise<Enrolment>
  totpConfirm: (code: string, password: string) => Promise<MadeCodes>
  totpDisable: (password: string) => Promise<unknown>
  recoveryCodes: (password: string) => Promise<MadeCodes>
  passkeys: () => Promise<PasskeyRow[]>
  /** ``passkeys.begin_register``: the options for the browser and, where the app keeps one, the token of the step. */
  passkeyBegin: (password: string) => Promise<{ options: unknown; token?: string }>
  /** ``password``: the same as for ``passkeyBegin``, for an app that checks it only when the passkey is made (nexpaper). */
  passkeyFinish: (step: { token?: string }, credential: Record<string, unknown>, name: string, password: string) => Promise<MadeCodes | unknown>
  passkeyRemove: (uid: string, password: string) => Promise<unknown>
  sessions: () => Promise<SessionRow[]>
  endSession: (uid: string) => Promise<unknown>
  access: () => Promise<AccessRow[]>
  disconnectAll: () => Promise<unknown>
  accessSeen: () => Promise<unknown>
}

/** What the boxes need to know of the own account (from the app's ``me``). */
export interface SecurityAccount {
  /** The app's name, for the file of the recovery codes (``<app>-recovery-codes-<name>.txt``). */
  app: string
  /** The username, for that file too. */
  name: string
  /** Signed in with a password. An account without one (only at its provider) sets up no authenticator app here: its
   * provider keeps the second factor (``account.factorAtProvider``, E70); other steps it confirms with a fresh sign-in
   * at the provider (``confirmLine(false)``): new codes, a passkey, turning off an app it has from before. */
  withPassword: boolean
  /** The authenticator app is set up. */
  totp: boolean
  /** ``factor.state``: none, required, active, passkey. */
  factorState?: string
  recoveryLeft: number
  /** The operator requires a second factor of everybody: the last one stays. */
  factorRequired?: boolean
  /** How many passkeys the account has (a second factor too: it has recovery codes, new ones whenever asked). */
  passkeys: number
  /** The operator allows passkeys (``passkeys_allowed``). */
  passkeysAllowed?: boolean
  /** ``passkeys.can_add``: the server can add one here (a public https address, or the page on localhost). */
  passkeysCanAdd?: boolean
  operator?: boolean
}

interface Common {
  t: Translate
  /** The app's words for an error of its calls (the module's error codes, ``accountErrorKey``). */
  problem: (error: unknown) => string
  /** Dates in this language; without, the kit's. */
  language?: string
  /** The app's own way to write a moment and a day (nextasks counts in the account's time zone, E14/E65); without,
   * the kit's ``formatMoment``/``formatDay`` in ``language``. */
  when?: (iso: string) => string
  day?: (iso: string) => string
}

/** Since 1.5.0: a provider the person signs in at again. ``label``: the words of its button (the app's, as on its
 * sign-in page); ``go``: off to the provider, which asks for the sign-in again, and back to this page. */
export interface FreshSignIn {
  key: string
  label: string
  go: () => void
}

/** Since 1.5.0, for the boxes that ask an account without a password for a fresh sign-in: the providers to sign in at,
 * read from the refusal of a call; none where the refusal is about something else. Without it the dialog only says so. */
interface Again {
  signInAgain?: (error: unknown) => FreshSignIn[]
}

/** What a step was refused with: the sentence, and where the person signs in again when it needs that. */
interface Trouble {
  text: string
  again: FreshSignIn[]
}

/** The refusal inside a dialog with the way out of it: the sentence, below it a button per provider. */
function AgainAtProvider({ trouble, busy }: { trouble: Trouble | null; busy: boolean }) {
  if (!trouble || trouble.again.length === 0) return null
  return (
    <div className="flex flex-col gap-2" data-testid="sign-in-again">
      <p role="alert" className="m-0 text-sm leading-5 text-[var(--nexui-danger)]">
        {trouble.text}
      </p>
      <Buttons>
        {trouble.again.map((way) => (
          <Button key={way.key} kind="secondary" icon="LogIn" size="sm" disabled={busy} onClick={way.go}>
            {way.label}
          </Button>
        ))}
      </Buttons>
    </div>
  )
}

/** The refusal as the dialog's own line, where there is nowhere to go for it (``AgainAtProvider`` says it else). */
function plainTrouble(trouble: Trouble | null): string | null {
  return trouble && trouble.again.length === 0 ? trouble.text : null
}

/** ``when``/``day`` of the app, else the kit's in the language. */
function useDates({ language, when, day }: Pick<Common, 'language' | 'when' | 'day'>) {
  const kitLanguage = useKitLanguage()
  const lang = language ?? kitLanguage
  return {
    moment: when ?? ((iso: string) => formatMoment(iso, lang)),
    date: day ?? ((iso: string) => formatDay(iso, lang)),
  }
}

/** A part of the page Security (``PAGES.security``): its title and hint. */
function pagePart(name: 'secondFactor' | 'recoveryCodes' | 'passkeys') {
  const found = PAGES.security.parts.find((entry) => entry.part === name)
  return { title: found?.title ?? 'account.security', hint: found?.hint ?? '' }
}

function AccountButton({ t, name, children, ...rest }: { t: Translate; name: ButtonName; children?: ReactNode } & Omit<Parameters<typeof Button>[0], 'kind' | 'icon' | 'size' | 'children'>) {
  const spec = BUTTONS[name]
  return (
    <Button {...rest} kind={spec.kind} icon={spec.icon} size={buttonSize(name)}>
      {children ?? t(name)}
    </Button>
  )
}

function confirmOf(t: Translate, name: ButtonName, label?: string) {
  const spec = BUTTONS[name]
  return { label: label ?? t(name), kind: spec.kind, icon: spec.icon }
}

/** The own password in a dialog, or the line that a fresh sign-in at the provider confirms (an account without one). */
export function OwnPassword({ t, withPassword, value, onChange, hint }: { t: Translate; withPassword: boolean; value: string; onChange: (value: string) => void; hint?: string }) {
  if (!withPassword) return <p className="m-0 text-sm text-[var(--nexui-text-muted)]">{t(confirmLine(false))}</p>
  return (
    <Field
      label={t(FIELDS.password.label)}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      type="password"
      autoComplete="current-password"
      hints={hint ? [hint] : []}
      data-testid="own-password"
    />
  )
}

/** Copies text; over http (no ``navigator.clipboard`` outside a secure context) through a hidden field and
 * ``execCommand('copy')``, as browsers still allow it there. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext !== false) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to the old way
  }
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.appendChild(field)
  field.select()
  let done: boolean
  try {
    done = document.execCommand('copy')
  } catch {
    done = false
  }
  field.remove()
  return done
}

function saveText(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/plain' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** The recovery codes, shown once: copy, save as a file, "I have them". */
export function RecoveryCodesShown({ t, account, codes, onDone }: { t: Translate; account: SecurityAccount; codes: string[]; onDone: () => void }) {
  const kit = useNexuiTexts()
  const [copied, setCopied] = useState(false)
  const text = codes.join('\n')
  return (
    <div className="flex flex-col gap-3" data-testid="recovery-codes">
      <Notice tone="warn" title={t('account.recoveryCodesTitle')}>
        {t('account.recoveryCodesLead')}
      </Notice>
      <ol className="m-0 grid list-none grid-cols-2 gap-2 rounded-[9px] bg-[var(--nexui-field)] px-4 py-3 font-mono text-sm">
        {codes.map((entry) => (
          <li key={entry}>{entry}</li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <AccountButton
          t={t}
          name="copy"
          testId="recovery-codes-copy"
          onClick={() => {
            void copyText(text).then(setCopied)
          }}
        >
          {copied ? kit.copied : kit.copy}
        </AccountButton>
        <AccountButton t={t} name="download" testId="recovery-codes-download" onClick={() => saveText(`${account.app}-recovery-codes-${account.name}.txt`, text)}>
          {t('account.recoveryCodesDownload')}
        </AccountButton>
        <AccountButton t={t} name="done" testId="recovery-codes-done" onClick={onDone}>
          {t('account.recoveryCodesDone')}
        </AccountButton>
      </div>
    </div>
  )
}

/**
 * The second factor (authenticator app) and the recovery codes, the two parts ``secondFactor`` and ``recoveryCodes``
 * of ``PAGES.security``. ``codes``/``onCodes``: where the page shows codes made elsewhere too (a first passkey), it
 * holds them and hands them in; else the box keeps its own. Where a step made codes, ``onChanged`` runs only after
 * "I have them" (loading the account again may build the page anew and lose them). An account without a password sets
 * up no app (its provider keeps the second factor); one it has from before it may turn off with a fresh sign-in.
 */
export function SecondFactorBoxes({
  t,
  problem,
  account,
  calls,
  onChanged,
  codes: heldCodes,
  onCodes,
  signInAgain,
}: Common & Again & {
  account: SecurityAccount
  calls: SecurityCalls
  onChanged: () => unknown
  codes?: string[] | null
  onCodes?: (codes: string[] | null) => void
}) {
  const kit = useNexuiTexts()
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null)
  const [asking, setAsking] = useState<'disable' | 'renew' | null>(null)
  const [digits, setDigits] = useState('')
  const [password, setPassword] = useState('')
  const [ownCodes, setOwnCodes] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [trouble, setTrouble] = useState<Trouble | null>(null)
  const codes = onCodes ? (heldCodes ?? null) : ownCodes
  const showCodes = (made: string[] | null) => (onCodes ? onCodes(made) : setOwnCodes(made))
  const [turnedOn, setTurnedOn] = useState(false)
  const { withPassword } = account
  // On from the first code on, also while the codes wait for "I have them" and the account is not loaded again.
  const totp = account.totp || turnedOn
  const waiting = calls.totpWaiting

  useEffect(() => {
    if (totp || !waiting || !withPassword) return
    let live = true
    waiting().then(
      (held) => {
        if (live && held && held.secret && held.qr_svg) setEnrolment(held)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [totp, waiting, withPassword])

  const factor = pagePart('secondFactor')
  const recovery = pagePart('recoveryCodes')
  const stateKey = (turnedOn && !account.totp ? 'active' : (account.factorState ?? (totp ? 'active' : 'none'))) as keyof typeof SECOND_FACTOR_STATE
  const state = SECOND_FACTOR_STATE[stateKey] ?? SECOND_FACTOR_STATE.none
  // The last factor stays while the operator requires one.
  const last = Boolean(account.factorRequired) && account.passkeys === 0
  const left = account.recoveryLeft
  const needsPassword = withPassword && !password
  // Every second factor has recovery codes: the app, a passkey (E70).
  const canRenew = totp || account.passkeys > 0
  const withCodes = canRenew || left > 0 || Boolean(codes)

  const close = () => {
    setEnrolment(null)
    setAsking(null)
    setDigits('')
    setPassword('')
    setTrouble(null)
  }

  const act = async (work: () => Promise<void>) => {
    setBusy(true)
    setTrouble(null)
    try {
      await work()
    } catch (error) {
      setTrouble({ text: problem(error), again: withPassword ? [] : (signInAgain?.(error) ?? []) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Box
        title={t(factor.title)}
        badge={
          <Badge tone={state === SECOND_FACTOR_STATE.active ? 'on' : 'off'} testId="second-factor-state">
            {t(state)}
          </Badge>
        }
        hint={t(factor.hint)}
        testId="second-factor"
        actions={
          !enrolment && !codes ? (
            totp ? (
              !last && <AccountButton t={t} name="account.totpRemove" testId="totp-remove" onClick={() => setAsking('disable')} />
            ) : (
              withPassword && <AccountButton t={t} name="account.totpSetup" testId="totp-setup" disabled={busy} onClick={() => void act(async () => setEnrolment(await calls.totpBegin()))} />
            )
          ) : undefined
        }
      >
        {!withPassword && !totp ? (
          // Where the operator requires a factor of this account (its provider does not check one), the passkey is
          // its way: the page that asks for the factor shows ``PasskeysBox`` beside these boxes (E70).
          <p className="m-0 text-sm text-[var(--nexui-text-muted)]" data-testid="factor-at-provider">
            {t(account.factorState === 'required' ? 'account.factorPasskeyHere' : 'account.factorAtProvider')}
          </p>
        ) : enrolment ? (
          <form
            className="flex flex-col gap-3"
            data-testid="totp-enrolment"
            onSubmit={(event) => {
              event.preventDefault()
              void act(async () => {
                const made = await calls.totpConfirm(digits.trim(), password)
                close()
                setTurnedOn(true)
                if (made.recovery_codes && made.recovery_codes.length > 0) showCodes(made.recovery_codes)
                else await onChanged()
              })
            }}
          >
            <p className="m-0 text-sm">{t('account.totpScan')}</p>
            <div className="flex justify-center">
              <img src={'data:image/svg+xml;utf8,' + encodeURIComponent(enrolment.qr_svg)} alt={t('account.totpQr')} width={196} height={196} className="rounded-[9px] bg-white p-2" />
            </div>
            <p className="m-0 text-xs text-[var(--nexui-text-muted)]">{t('account.totpKey')}</p>
            <code className="block rounded-[9px] bg-[var(--nexui-field)] px-3 py-2 font-mono text-xs break-all" data-testid="totp-secret">
              {enrolment.secret.replace(/(.{4})/g, '$1 ').trim()}
            </code>
            <Field label={t('account.totpCode')} value={digits} onChange={(event) => setDigits(event.target.value)} autoComplete="one-time-code" inputMode="numeric" autoFocus mono data-testid="totp-code" />
            <OwnPassword t={t} withPassword={withPassword} value={password} onChange={setPassword} hint={t('account.totpPasswordHint')} />
            {trouble && <Notice tone="danger">{trouble.text}</Notice>}
            <div className="flex flex-wrap gap-2">
              <AccountButton t={t} name="cancel" onClick={close}>
                {kit.cancel}
              </AccountButton>
              <AccountButton t={t} name="confirm" type="submit" testId="totp-confirm" disabled={busy || digits.trim().length !== CODE_DIGITS || needsPassword}>
                {t('account.totpConfirm')}
              </AccountButton>
            </div>
          </form>
        ) : (
          <>
            {totp && last && <p className="m-0 text-xs text-[var(--nexui-text-muted)]" data-testid="totp-last">{t('account.factorLast')}</p>}
            {trouble && asking === null && <Notice tone="danger">{trouble.text}</Notice>}
          </>
        )}
      </Box>
      {asking === 'disable' && (
        <ConfirmDialog
          title={t('account.totpRemove')}
          text={t(withPassword ? 'account.totpRemoveText' : 'account.totpRemoveTextFresh')}
          confirm={confirmOf(t, 'account.totpRemove')}
          cancel={kit.cancel}
          closeLabel={kit.close}
          busy={busy}
          error={plainTrouble(trouble)}
          confirmDisabled={needsPassword}
          onCancel={close}
          onConfirm={() =>
            void act(async () => {
              await calls.totpDisable(password)
              close()
              setTurnedOn(false)
              await onChanged()
            })
          }
          testId="totp-remove-dialog"
        >
          <OwnPassword t={t} withPassword={withPassword} value={password} onChange={setPassword} />
          <AgainAtProvider trouble={trouble} busy={busy} />
        </ConfirmDialog>
      )}

      {withCodes && (
        <Box
          title={t(recovery.title)}
          badge={!codes && <Badge tone={left < LOW_RECOVERY_CODES ? 'warn' : 'off'}>{t('account.recoveryLeft', { count: left })}</Badge>}
          hint={t(recovery.hint)}
          testId="recovery-part"
          actions={!codes && canRenew && <AccountButton t={t} name="account.recoveryCodesNew" testId="recovery-codes-new" onClick={() => setAsking('renew')} />}
        >
          {codes ? (
            <RecoveryCodesShown
              t={t}
              account={account}
              codes={codes}
              onDone={() => {
                showCodes(null)
                void onChanged()
              }}
            />
          ) : (
            canRenew && left < LOW_RECOVERY_CODES && <Notice tone="warn">{t('account.recoveryCodesLow')}</Notice>
          )}
        </Box>
      )}
      {asking === 'renew' && (
        <ConfirmDialog
          title={t('account.recoveryCodesNew')}
          text={t(withPassword ? 'account.recoveryCodesNewText' : 'account.recoveryCodesNewTextFresh')}
          confirm={confirmOf(t, 'account.recoveryCodesNew')}
          cancel={kit.cancel}
          closeLabel={kit.close}
          busy={busy}
          error={plainTrouble(trouble)}
          confirmDisabled={needsPassword}
          onCancel={close}
          onConfirm={() =>
            void act(async () => {
              const made = await calls.recoveryCodes(password)
              close()
              showCodes(made.recovery_codes ?? null)
            })
          }
          testId="recovery-codes-dialog"
        >
          <OwnPassword t={t} withPassword={withPassword} value={password} onChange={setPassword} />
          <AgainAtProvider trouble={trouble} busy={busy} />
        </ConfirmDialog>
      )}
    </>
  )
}

/**
 * "Passkeys" (``PAGES.security`` part ``passkeys``). Shown where passkeys can work at all (the operator allows them);
 * an account that has passkeys sees them in any case, to remove them. ``onCodes``: a first passkey of an account
 * without codes may bring them (nexdiary, nexpaper); without ``onCodes`` the box shows them itself.
 */
export function PasskeysBox({
  t,
  problem,
  language,
  when,
  day,
  account,
  calls,
  onChanged,
  onCodes,
  signInHref = '/settings/sign-in',
  signInAgain,
}: Common & Again & {
  account: SecurityAccount
  calls: SecurityCalls
  onChanged: () => unknown
  onCodes?: (codes: string[]) => void
  /** Server › Sign-in, where an operator enters the public address. */
  signInHref?: string
}) {
  const kit = useNexuiTexts()
  const dates = useDates({ language, when, day })
  const [keys, setKeys] = useState<PasskeyRow[] | null>(null)
  const [asking, setAsking] = useState<{ kind: 'add' } | { kind: 'remove'; key: PasskeyRow } | null>(null)
  const [password, setPassword] = useState('')
  const [label, setLabel] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [trouble, setTrouble] = useState<Trouble | null>(null)
  const [busy, setBusy] = useState(false)
  const list = calls.passkeys
  const load = useCallback(() => {
    list().then(setKeys, () => setKeys([]))
  }, [list])
  useEffect(load, [load])
  if (keys === null) return null
  const allowed = account.passkeysAllowed !== false
  if (!allowed && keys.length === 0) return null
  const { withPassword } = account
  const inBrowser = passkeysSupported()
  const serverCan = account.passkeysCanAdd !== false
  // The last factor stays while the operator requires one: the only passkey of an account without the app.
  const lastKey = Boolean(account.factorRequired) && !account.totp && keys.length === 1

  const close = () => {
    setAsking(null)
    setPassword('')
    setTrouble(null)
  }
  const act = async () => {
    if (!asking) return
    setBusy(true)
    setTrouble(null)
    try {
      if (asking.kind === 'add') {
        const step = await calls.passkeyBegin(password)
        let credential: Record<string, unknown>
        try {
          credential = await createPasskey(step.options)
        } catch (error) {
          if (error instanceof PasskeyStop && error.reason === 'cancelled') {
            close()
            return
          }
          if (error instanceof PasskeyStop) {
            setTrouble({ text: t('account.passkeyOnDevice'), again: [] })
            return
          }
          throw error
        }
        const made = (await calls.passkeyFinish(step, credential, label.trim(), password)) as MadeCodes | null
        const fresh = made && Array.isArray(made.recovery_codes) && made.recovery_codes.length > 0 ? made.recovery_codes : null
        if (fresh) {
          // The account is loaded again after "I have them" (where the page holds the codes: by SecondFactorBoxes).
          if (onCodes) onCodes(fresh)
          else setCodes(fresh)
          close()
          load()
          return
        }
      } else {
        await calls.passkeyRemove(asking.key.uid, password)
      }
      close()
      load()
      await onChanged()
    } catch (error) {
      setTrouble({ text: problem(error), again: withPassword ? [] : (signInAgain?.(error) ?? []) })
    } finally {
      setBusy(false)
    }
  }
  const adding = asking?.kind === 'add'
  const part = pagePart('passkeys')
  const addition = allowed && inBrowser && (
    <PasskeyAddition
      t={t}
      canAdd={serverCan}
      operator={Boolean(account.operator)}
      onAdd={() => {
        setLabel(guessPasskeyName())
        setAsking({ kind: 'add' })
      }}
      signInHref={signInHref}
    />
  )
  return (
    <Box title={t(part.title)} hint={t(part.hint)} testId="passkeys" actions={serverCan && addition}>
      {keys.length > 0 && (
        <Rows label={t(part.title)}>
          {keys.map((key) => (
            <Row
              key={key.uid}
              icon="Fingerprint"
              name={key.name || t(part.title)}
              detail={t('account.passkeyMeta', {
                since: dates.date(key.created_at),
                used: key.last_used_at ? dates.moment(key.last_used_at) : t('account.passkeyNever'),
              })}
              action={
                !lastKey && (
                  <AccountButton t={t} name="account.passkeyRemove" aria-label={t('account.passkeyRemoveNamed', { name: key.name || t(part.title) })} testId="passkey-remove" onClick={() => setAsking({ kind: 'remove', key })} />
                )
              }
            />
          ))}
        </Rows>
      )}
      {lastKey && <p className="m-0 text-xs text-[var(--nexui-text-muted)]" data-testid="passkey-last">{t('account.factorLast')}</p>}
      {allowed && !inBrowser && (
        <p className="m-0 text-xs text-[var(--nexui-text-muted)]" data-testid="passkeys-unavailable">
          {t('account.passkeysUnavailable')}
        </p>
      )}
      {!serverCan && addition}
      {codes && (
        <RecoveryCodesShown
          t={t}
          account={account}
          codes={codes}
          onDone={() => {
            setCodes(null)
            void onChanged()
          }}
        />
      )}
      {asking && (
        <ConfirmDialog
          title={adding ? t('account.passkeyAdd') : t('account.passkeyRemove')}
          text={adding ? t('account.passkeyHow') : t('account.passkeyRemoveText')}
          confirm={confirmOf(t, adding ? 'account.passkeyAdd' : 'account.passkeyRemove')}
          cancel={kit.cancel}
          closeLabel={kit.close}
          busy={busy}
          error={plainTrouble(trouble)}
          confirmDisabled={(withPassword && !password) || (adding && !label.trim())}
          onCancel={close}
          onConfirm={() => void act()}
          testId={adding ? 'passkey-add-dialog' : 'passkey-remove-dialog'}
        >
          {adding && <Field label={t('account.passkeyName')} value={label} onChange={(event) => setLabel(event.target.value)} maxLength={PASSKEY_NAME_MAX} data-testid="passkey-name" />}
          <OwnPassword t={t} withPassword={withPassword} value={password} onChange={setPassword} />
          <AgainAtProvider trouble={trouble} busy={busy} />
        </ConfirmDialog>
      )}
    </Box>
  )
}

/** "Signed-in devices" (``PAGES.security`` part ``sessions``): browsers and paired devices, this browser marked, each
 * signed out alone with when it was last seen and from where; under them what "Sign out everywhere else" ends and what
 * stays, and the button, asked once more and grey while this browser is the only one. ``children``: rows or lines of
 * the app's own below the list (nexdiary's devices of the family). */
export function SessionsBox({
  t,
  problem,
  language,
  when,
  day,
  calls,
  onEverywhere,
  busy = false,
  children,
}: Common & { calls: SecurityCalls; onEverywhere: () => Promise<unknown>; busy?: boolean; children?: ReactNode }) {
  const kit = useNexuiTexts()
  const dates = useDates({ language, when, day })
  const [rows, setRows] = useState<SessionRow[] | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [ending, setEnding] = useState(false)
  const list = calls.sessions
  const load = useCallback(() => {
    list().then(setRows, () => setRows([]))
  }, [list])
  useEffect(load, [load])
  if (rows === null) return null
  const others = rows.some((row) => !row.current)
  const everywhere = async () => {
    setEnding(true)
    setTrouble(null)
    try {
      await onEverywhere()
      setAsking(false)
      load()
    } catch (error) {
      setTrouble(problem(error))
    } finally {
      setEnding(false)
    }
  }
  return (
    <Box
      title={t('account.sessions')}
      hint={t('account.signOutEverywhereHint')}
      testId="sessions"
      actions={<AccountButton t={t} name="account.signOutEverywhere" disabled={busy || ending || !others} testId="sign-out-everywhere" onClick={() => setAsking(true)} />}
    >
      <Rows label={t('account.sessions')}>
        {rows.map((row) => {
          const seen = row.current ? null : dates.moment(row.last_seen_at ?? row.created_at)
          const detail = [seen, row.address].filter(Boolean).join(' · ')
          return (
            <Row
              key={row.uid}
              icon={row.device || row.phone ? 'Smartphone' : 'Monitor'}
              name={<span title={row.label}>{row.device ? `${t('account.sessionDevice')}: ${row.label}` : row.label || t('account.sessions')}</span>}
              badge={row.current ? <Badge tone="on">{t('account.sessionThis')}</Badge> : undefined}
              detail={detail || undefined}
              action={
                !row.current && (
                  <AccountButton
                    t={t}
                    name="account.sessionSignOut"
                    testId="session-sign-out"
                    onClick={() => {
                      setTrouble(null)
                      calls.endSession(row.uid).then(load, (error: unknown) => setTrouble(problem(error)))
                    }}
                  />
                )
              }
            />
          )
        })}
      </Rows>
      {children}
      {trouble && !asking && <Notice tone="danger">{trouble}</Notice>}
      {asking && (
        <ConfirmDialog
          title={t('account.signOutEverywhere')}
          text={t('account.signOutEverywhereText')}
          confirm={confirmOf(t, 'account.signOutEverywhere')}
          cancel={kit.cancel}
          closeLabel={kit.close}
          busy={ending}
          error={trouble}
          onCancel={() => {
            setAsking(false)
            setTrouble(null)
          }}
          onConfirm={() => void everywhere()}
          testId="sign-out-everywhere-dialog"
        />
      )}
    </Box>
  )
}

/** After a password set through a link: what still has access, "Disconnect all", or put the list away. With nothing
 * left that has access, the line that the operator made the link, where it is so (``byOperator``); else nothing. */
export function RemainingAccess({ t, problem, calls, onDone, byOperator = false }: Common & { calls: SecurityCalls; onDone: () => void; byOperator?: boolean }) {
  const [entries, setEntries] = useState<AccessRow[] | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  const list = calls.access
  useEffect(() => {
    list().then(setEntries, () => setEntries([]))
  }, [list])
  if (entries === null) return null
  if (entries.length === 0 && !byOperator) return null
  const finish = (call: () => Promise<unknown>) => {
    setTrouble(null)
    call().then(onDone, (error: unknown) => setTrouble(problem(error)))
  }
  return (
    <Notice tone="warn" title={entries.length > 0 ? t('account.remainingAccess') : t('account.resetByOperator')} testId="remaining-access">
      {entries.length > 0 && (
        <ul className="m-0 list-disc pl-5">
          {entries.map((entry) => (
            <li key={`${entry.kind}-${entry.id}`}>{entry.label}</li>
          ))}
        </ul>
      )}
      {trouble && <p className="m-0 mt-2 text-[var(--nexui-danger)]">{trouble}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {entries.length > 0 && <AccountButton t={t} name="account.disconnectAll" testId="disconnect-all" onClick={() => finish(calls.disconnectAll)} />}
        <AccountButton t={t} name="done" testId="remaining-access-done" onClick={() => finish(calls.accessSeen)}>
          {t('account.remainingAccessSeen')}
        </AccountButton>
      </div>
    </Notice>
  )
}

/** The emergency switch is down (``<APP>_SECOND_FACTOR_OFF``, ``NOTICES``): said plainly at the top of the own account
 * and of the operator's sign-in settings, as long as the server says so. */
export function SecondFactorOffNotice({ t, on }: { t: Translate; on?: boolean }) {
  if (!on) return null
  return (
    <Notice tone="warn" title={t('account.secondFactorOff')} testId="second-factor-off">
      {t('account.secondFactorOffHint')}
    </Notice>
  )
}
