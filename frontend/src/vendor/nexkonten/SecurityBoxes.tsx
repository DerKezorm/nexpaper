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
 *   prefilled from the device, and the current password, or the line that a fresh sign-in at the provider confirms),
 *   then the browser asks; removing with the password. Where the server cannot add one, ``PasskeyAddition`` says what
 *   is missing; where the browser cannot, a line says so. A first passkey that brings recovery codes shows them.
 * - ``SessionsBox``: "Signed-in devices", this browser marked, each signed out alone, "Sign out everywhere else".
 * - ``RemainingAccess``: after a password set through a link, what still has access, "Disconnect all".
 * - ``SecondFactorOffNotice``: the emergency switch ``<APP>_SECOND_FACTOR_OFF`` is down.
 *
 * The app hands in its calls (``SecurityCalls``: its routes stay its own), its error words (``problem``) and what to do
 * after a change (``onChanged``: load the account again). Copied unchanged into frontend/src/vendor/nexkonten/ by
 * bauplaene/konten/tools/sync.py; changed only there.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'

import { Badge, Box, Button, ConfirmDialog, Field, Notice, Row, Rows, formatDay, formatMoment, useNexuiLanguage, useNexuiTexts } from '../nexui'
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
  current?: boolean
  created_at: string
  last_seen_at?: string | null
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
  passkeyFinish: (step: { token?: string }, credential: Record<string, unknown>, name: string) => Promise<MadeCodes | unknown>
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
  /** Signed in with a password; an account without one confirms with a fresh sign-in at the provider. */
  withPassword: boolean
  /** The authenticator app is set up. */
  totp: boolean
  /** ``factor.state``: none, required, active, passkey. */
  factorState?: string
  recoveryLeft: number
  /** The operator requires a second factor of everybody: the last one stays. */
  factorRequired?: boolean
  /** How many passkeys the account has (a second factor too). */
  passkeys?: number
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
            void navigator.clipboard?.writeText(text).then(
              () => setCopied(true),
              () => undefined,
            )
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
 * holds them and hands them in; else the box keeps its own.
 */
export function SecondFactorBoxes({
  t,
  problem,
  account,
  calls,
  onChanged,
  codes: heldCodes,
  onCodes,
}: Common & {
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
  const [trouble, setTrouble] = useState<string | null>(null)
  const codes = onCodes ? (heldCodes ?? null) : ownCodes
  const showCodes = (made: string[] | null) => (onCodes ? onCodes(made) : setOwnCodes(made))
  const { withPassword, totp } = account
  const waiting = calls.totpWaiting

  useEffect(() => {
    if (!withPassword || totp || !waiting) return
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
  }, [withPassword, totp, waiting])

  const factor = pagePart('secondFactor')
  const recovery = pagePart('recoveryCodes')
  const stateKey = (account.factorState ?? (totp ? 'active' : 'none')) as keyof typeof SECOND_FACTOR_STATE
  const state = SECOND_FACTOR_STATE[stateKey] ?? SECOND_FACTOR_STATE.none
  // The last factor stays while the operator requires one.
  const last = Boolean(account.factorRequired) && (account.passkeys ?? 0) === 0
  const left = account.recoveryLeft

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
      setTrouble(problem(error))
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
          withPassword && !enrolment && !codes ? (
            totp ? (
              !last && <AccountButton t={t} name="account.totpRemove" testId="totp-remove" onClick={() => setAsking('disable')} />
            ) : (
              <AccountButton t={t} name="account.totpSetup" testId="totp-setup" disabled={busy} onClick={() => void act(async () => setEnrolment(await calls.totpBegin()))} />
            )
          ) : undefined
        }
      >
        {!withPassword ? (
          <p className="m-0 text-sm text-[var(--nexui-text-muted)]">{t('account.factorAtProvider')}</p>
        ) : enrolment ? (
          <form
            className="flex flex-col gap-3"
            data-testid="totp-enrolment"
            onSubmit={(event) => {
              event.preventDefault()
              void act(async () => {
                const made = await calls.totpConfirm(digits.trim(), password)
                close()
                if (made.recovery_codes && made.recovery_codes.length > 0) showCodes(made.recovery_codes)
                await onChanged()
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
            <OwnPassword t={t} withPassword value={password} onChange={setPassword} hint={t('account.totpPasswordHint')} />
            {trouble && <Notice tone="danger">{trouble}</Notice>}
            <div className="flex flex-wrap gap-2">
              <AccountButton t={t} name="cancel" onClick={close}>
                {kit.cancel}
              </AccountButton>
              <AccountButton t={t} name="confirm" type="submit" testId="totp-confirm" disabled={busy || digits.trim().length !== CODE_DIGITS || !password}>
                {t('account.totpConfirm')}
              </AccountButton>
            </div>
          </form>
        ) : (
          <>
            {totp && last && <p className="m-0 text-xs text-[var(--nexui-text-muted)]" data-testid="totp-last">{t('account.factorLast')}</p>}
            {trouble && asking === null && <Notice tone="danger">{trouble}</Notice>}
          </>
        )}
      </Box>
      {asking === 'disable' && (
        <ConfirmDialog
          title={t('account.totpRemove')}
          text={t('account.totpRemoveText')}
          confirm={confirmOf(t, 'account.totpRemove')}
          cancel={kit.cancel}
          closeLabel={kit.close}
          busy={busy}
          error={trouble}
          confirmDisabled={!password}
          onCancel={close}
          onConfirm={() =>
            void act(async () => {
              await calls.totpDisable(password)
              close()
              await onChanged()
            })
          }
          testId="totp-remove-dialog"
        >
          <OwnPassword t={t} withPassword value={password} onChange={setPassword} />
        </ConfirmDialog>
      )}

      {withPassword && (totp || codes) && (
        <Box
          title={t(recovery.title)}
          badge={!codes && <Badge tone={left < LOW_RECOVERY_CODES ? 'warn' : 'off'}>{t('account.recoveryLeft', { count: left })}</Badge>}
          hint={t(recovery.hint)}
          testId="recovery-part"
          actions={!codes && <AccountButton t={t} name="account.recoveryCodesNew" testId="recovery-codes-new" onClick={() => setAsking('renew')} />}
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
            totp && left < LOW_RECOVERY_CODES && <Notice tone="warn">{t('account.recoveryCodesLow')}</Notice>
          )}
        </Box>
      )}
      {asking === 'renew' && (
        <ConfirmDialog
          title={t('account.recoveryCodesNew')}
          text={t('account.recoveryCodesNewText')}
          confirm={confirmOf(t, 'account.recoveryCodesNew')}
          cancel={kit.cancel}
          closeLabel={kit.close}
          busy={busy}
          error={trouble}
          confirmDisabled={!password}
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
          <OwnPassword t={t} withPassword value={password} onChange={setPassword} />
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
  account,
  calls,
  onChanged,
  onCodes,
  signInHref = '/settings/sign-in',
}: Common & {
  account: SecurityAccount
  calls: SecurityCalls
  onChanged: () => unknown
  onCodes?: (codes: string[]) => void
  /** Server › Sign-in, where an operator enters the public address. */
  signInHref?: string
}) {
  const kit = useNexuiTexts()
  const kitLanguage = useNexuiLanguage()
  const lang = language ?? kitLanguage
  const [keys, setKeys] = useState<PasskeyRow[] | null>(null)
  const [asking, setAsking] = useState<{ kind: 'add' } | { kind: 'remove'; key: PasskeyRow } | null>(null)
  const [password, setPassword] = useState('')
  const [label, setLabel] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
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
            setTrouble(t('account.passkeyOnDevice'))
            return
          }
          throw error
        }
        const made = (await calls.passkeyFinish(step, credential, label.trim())) as MadeCodes | null
        const fresh = made && Array.isArray(made.recovery_codes) && made.recovery_codes.length > 0 ? made.recovery_codes : null
        if (fresh) {
          if (onCodes) onCodes(fresh)
          else setCodes(fresh)
        }
      } else {
        await calls.passkeyRemove(asking.key.uid, password)
      }
      close()
      load()
      await onChanged()
    } catch (error) {
      setTrouble(problem(error))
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
                since: formatDay(key.created_at, lang),
                used: key.last_used_at ? formatMoment(key.last_used_at, lang) : t('account.passkeyNever'),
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
      {codes && <RecoveryCodesShown t={t} account={account} codes={codes} onDone={() => setCodes(null)} />}
      {asking && (
        <ConfirmDialog
          title={adding ? t('account.passkeyAdd') : t('account.passkeyRemove')}
          text={adding ? t('account.passkeyHow') : t('account.passkeyRemoveText')}
          confirm={confirmOf(t, adding ? 'account.passkeyAdd' : 'account.passkeyRemove')}
          cancel={kit.cancel}
          closeLabel={kit.close}
          busy={busy}
          error={trouble}
          confirmDisabled={(withPassword && !password) || (adding && !label.trim())}
          onCancel={close}
          onConfirm={() => void act()}
          testId={adding ? 'passkey-add-dialog' : 'passkey-remove-dialog'}
        >
          {adding && <Field label={t('account.passkeyName')} value={label} onChange={(event) => setLabel(event.target.value)} maxLength={PASSKEY_NAME_MAX} data-testid="passkey-name" />}
          <OwnPassword t={t} withPassword={withPassword} value={password} onChange={setPassword} />
        </ConfirmDialog>
      )}
    </Box>
  )
}

/** "Signed-in devices" (``PAGES.security`` part ``sessions``): browsers and paired devices, this browser marked, each
 * signed out alone; under them what "Sign out everywhere else" ends and what stays, and the button. */
export function SessionsBox({ t, problem, language, calls, onEverywhere, busy = false }: Common & { calls: SecurityCalls; onEverywhere: () => Promise<unknown>; busy?: boolean }) {
  const kitLanguage = useNexuiLanguage()
  const lang = language ?? kitLanguage
  const [rows, setRows] = useState<SessionRow[] | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  const list = calls.sessions
  const load = useCallback(() => {
    list().then(setRows, () => setRows([]))
  }, [list])
  useEffect(load, [load])
  if (rows === null) return null
  return (
    <Box
      title={t('account.sessions')}
      hint={t('account.signOutEverywhereHint')}
      testId="sessions"
      actions={<AccountButton t={t} name="account.signOutEverywhere" disabled={busy} testId="sign-out-everywhere" onClick={() => void onEverywhere().then(load)} />}
    >
      <Rows label={t('account.sessions')}>
        {rows.map((row) => (
          <Row
            key={row.uid}
            icon={row.device ? 'Smartphone' : 'Monitor'}
            name={<span title={row.label}>{row.device ? `${t('account.sessionDevice')}: ${row.label}` : row.label || t('account.sessions')}</span>}
            badge={row.current ? <Badge tone="on">{t('account.sessionThis')}</Badge> : undefined}
            detail={row.current ? undefined : formatMoment(row.last_seen_at ?? row.created_at, lang)}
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
        ))}
      </Rows>
      {trouble && <Notice tone="danger">{trouble}</Notice>}
    </Box>
  )
}

/** After a password set through a link: what still has access, "Disconnect all", or put the list away. */
export function RemainingAccess({ t, problem, calls, onDone }: Common & { calls: SecurityCalls; onDone: () => void }) {
  const [entries, setEntries] = useState<AccessRow[] | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  const list = calls.access
  useEffect(() => {
    list().then(setEntries, () => setEntries([]))
  }, [list])
  if (entries === null) return null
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
