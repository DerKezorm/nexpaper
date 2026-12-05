/**
 * The pages before signing in: the first account (with the setup code from the server's log),
 * signing in (password, then the second factor; a passkey alone; or a button per sign-in provider), setting up the
 * second factor right after the password where the operator asks for one, and accepting an invitation.
 *
 * Sign-in providers: the password form, the line "or", a button per
 * active provider in the order of the operator's list. With the password sign-in off only the buttons show, and small
 * at the bottom the operator's way in with the password. An error from `?error=` stands above the form, as a sentence
 * of the module (`oidc.error.*`), never as the raw code.
 */
import { Fingerprint } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { ApiError, api, authApi, intakeApi, passkeyApi, type Me, type Methods } from '../api/client'
import { AccountButton } from '../components/AccountButton'
import { Wordmark } from '../components/Logo'
import { OrLine, ProviderButtons } from '../components/ProviderButtons'
import { KeepCodes, RecoveryCodes } from '../components/RecoveryCodes'
import { ThemeSwitcher } from '../components/ThemeSwitcher'
import i18n from '../i18n'
import { errorText } from '../lib/errors'
import { safeNext, useAuth } from '../state/auth'
import { fieldLabel, followUsername, newPasswordProblem, screenFields, SETUP_PAGE, setupNotes, type AccountField, type AccountScreen, type ButtonName } from '../vendor/nexkonten/konten'
import { getPasskey, PasskeyStop, passkeysSupported } from '../vendor/nexkonten/webauthn'
import { Field } from '../vendor/nexui'
import { UpdateSetupRow } from '../vendor/nexupdates/UpdateSetupRow'
import { Input } from './settings/ui'

function AuthFrame({ title, text, children, wide = false }: { title: string; text?: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between px-5 py-4">
        <Wordmark size={32} />
        <ThemeSwitcher />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-[8vh] pb-10">
        <div className={`card w-full p-7 ${wide ? 'max-w-lg' : 'max-w-sm'}`}>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {text && <p className="mt-1 text-sm text-ink-2">{text}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  )
}

/** The main button of a sign-in page: kind and symbol from the shared account module (`BUTTONS`), the words nexpaper's. */
function Primary({ name = 'confirm', children, busy = false }: { name?: ButtonName; children: ReactNode; busy?: boolean }) {
  return (
    <AccountButton name={name} type="submit" wide busy={busy}>
      {children}
    </AccountButton>
  )
}

function Problem({ code }: { code: string | null }) {
  if (!code) return null
  return (
    <p role="alert" className="rounded-xl border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">
      {errorText(code)}
    </p>
  )
}

const OUTLINE = 'btn btn-ghost h-11 w-full'

const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : 'internal_error')

type Values = Partial<Record<AccountField, string>>

/**
 * The fields of a screen of the shared account module (`SCREENS`: setup, invitation, sign-in, forgotten and new
 * password), in its order, with its labels, hints, types and lengths, each label joined to its field. The username
 * follows the display name until somebody types in it (`followUsername`).
 */
function AccountFields({ screen, values, onChange, first = true }: { screen: AccountScreen; values: Values; onChange: (next: Values) => void; first?: boolean }) {
  const { t } = useTranslation()
  const [touched, setTouched] = useState(false)
  return (
    <>
      {screenFields(screen, { autoComplete: { login: 'username webauthn' } }).map((spec, index) => (
        <Field
          key={spec.field}
          label={t(spec.label)}
          hints={spec.hints.map((hint) => t(hint))}
          type={spec.type === 'select' ? 'text' : spec.type}
          autoComplete={spec.autoComplete}
          maxLength={spec.maxLength || undefined}
          autoFocus={first && index === 0}
          value={values[spec.field] ?? ''}
          onChange={(event) => {
            const value = event.target.value
            const next: Values = { ...values, [spec.field]: value }
            if (spec.field === 'username') setTouched(true)
            if (spec.field === 'displayName' && (SCREEN_FOLLOWS as readonly string[]).includes(screen)) {
              next.username = followUsername({ touched, username: values.username ?? '' }, value)
            }
            onChange(next)
          }}
        />
      ))}
    </>
  )
}

/** The screens where the username follows the display name. */
const SCREEN_FOLLOWS = ['setup', 'invite'] as const

export function SetupPage() {
  const { t } = useTranslation()
  const { status, setMe } = useAuth()
  const [values, setValues] = useState<Values>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [factorRequired, setFactorRequired] = useState(false)
  // U1: "Nach neuen Versionen sehen", ticked by default.
  const [updateCheck, setUpdateCheck] = useState(true)
  useEffect(() => {
    void authApi.setupState().then((state) => setFactorRequired(Boolean(state.factor_required)), () => undefined)
  }, [])
  if (status === 'loading') return null
  if (status !== 'setup') return <Navigate to="/" replace />
  return (
    <AuthFrame title={t(SETUP_PAGE.title)} text={t(SETUP_PAGE.subtitle)}>
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          const wrong = newPasswordProblem(values.newPassword ?? '', values.passwordRepeat ?? '')
          if (wrong) return setProblem(wrong === 'account.passwordMismatch' ? 'password_mismatch' : 'password_too_short')
          setBusy(true)
          setProblem(null)
          try {
            setMe(
              await authApi.setup({
                code: (values.setupCode ?? '').trim(),
                display_name: (values.displayName ?? '').trim(),
                name: (values.username ?? '').trim(),
                email: (values.email ?? '').trim(),
                password: values.newPassword ?? '',
                password_confirm: values.passwordRepeat ?? '',
                language: i18n.language,
                update_check: updateCheck,
              }),
            )
          } catch (error) {
            setProblem(codeOf(error))
          } finally {
            setBusy(false)
          }
        }}
      >
        <Problem code={problem} />
        <AccountFields screen="setup" values={values} onChange={setValues} />
        {/* U1: asked once; nexpaper has no bell (U19), but pairs devices (U24): the hint says it asks when an operator
            opens "Über", and once a day while a device of an operator wants to hear of new versions. */}
        <UpdateSetupRow app="nexpaper" checked={updateCheck} onChange={setUpdateCheck} bell={false} devices language={i18n.language} />
        {setupNotes({ factorRequired }).map((note) => (
          <p key={note} className="text-xs text-muted">
            {t(note)}
          </p>
        ))}
        <Primary name="setupSubmit" busy={busy}>{t('auth.setup.submit')}</Primary>
      </form>
    </AuthFrame>
  )
}

/** "Auf diesem Gerät angemeldet bleiben": on from the start. `days`: how long such a sign-in lasts without
 * use (`NEXPAPER_SESSION_DAYS`, from `/auth/methods`); the sentence waits until the server said it. */
function Remember({ on, onChange, days }: { on: boolean; onChange: (value: boolean) => void; days?: number }) {
  const { t } = useTranslation()
  const ends = typeof days === 'number' && days > 0 ? `${t('auth.remember.ends', { count: days })} ` : ''
  return (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]" />
      <span>
        <span className="font-semibold">{t('auth.remember.label')}</span>
        <span className="block text-xs text-muted">{ends + t('auth.remember.hint')}</span>
      </span>
    </label>
  )
}

/** The browser said no to a passkey: cancelled, or none there. Anything else is the server's word. */
function passkeyProblem(error: unknown): string {
  if (error instanceof ApiError) return error.code
  // The browser's dialog closed (or ran out), as the module's `getPasskey` says (konten 1.4.0).
  if (error instanceof PasskeyStop) return 'passkey_cancelled'
  return 'passkey_unsupported'
}

export function LoginPage() {
  const { t } = useTranslation()
  const { status, me, setMe } = useAuth()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [methods, setMethods] = useState<Methods | null>(null)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  // Back from the provider with a second factor to give: the code step at once. The server names in the address what
  // the password's answer names (konten 1.4.0): `totp=0` no authenticator, `passkey=1` a passkey, `code=0` no code.
  const [step, setStep] = useState<'password' | 'code'>(params.get('step') === 'code' ? 'code' : 'password')
  const [waiting, setWaiting] = useState<{ totp: boolean; passkey: boolean; code: boolean }>(() => ({
    totp: params.get('totp') !== '0',
    passkey: params.get('passkey') === '1',
    code: params.get('code') !== '0',
  }))
  const [code, setCode] = useState('')
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(params.get('error'))
  // Password sign-in off: the form waits behind "Sign in as the operator with a password".
  const [operatorWay, setOperatorWay] = useState(false)
  const next = safeNext(params.get('next'))

  useEffect(() => {
    void authApi.methods().then(setMethods, () => setMethods({ password: true, providers: [], passkeys: false }))
  }, [])

  if (status === 'loading') return null
  if (status === 'setup') return <Navigate to="/setup" replace />
  if (status === 'signedIn' && me && (me.session_stage === 'setup' || me.session_stage === 'codes')) return <SecondFactorSetup me={me} next={next} />
  if (status === 'signedIn') return <Navigate to={next} replace />

  const passkeys = Boolean(methods?.passkeys) && passkeysSupported()

  const signedIn = async () => {
    const account = await authApi.me()
    setMe(account)
    if (account.session_stage === 'full' || !account.session_stage) navigate(next, { replace: true })
  }

  const submit = async () => {
    if (step === 'password' && !name.trim()) return setProblem('name_missing')
    if (step === 'password' && !password) return setProblem('password_missing')
    setBusy(true)
    setProblem(null)
    try {
      if (step === 'code') await authApi.code(code.trim(), remember)
      else {
        const answer = await authApi.login(name.trim(), password, remember)
        if ('second_factor' in answer) {
          setPassword('')
          setCode('')
          setWaiting({ totp: answer.totp, passkey: answer.passkey, code: answer.code !== false })
          setStep('code')
          return
        }
      }
      await signedIn()
    } catch (error) {
      const found = codeOf(error)
      setProblem(found)
      if (found === 'second_factor_expired') {
        setStep('password')
        setCode('')
      }
    } finally {
      setBusy(false)
    }
  }

  const withPasskey = async () => {
    setBusy(true)
    setProblem(null)
    try {
      const { options } = await passkeyApi.signInBegin()
      const credential = await getPasskey(options)
      await passkeyApi.signIn(credential, remember)
      await signedIn()
    } catch (error) {
      setProblem(passkeyProblem(error))
    } finally {
      setBusy(false)
    }
  }

  const passkeyButton = (
    <button type="button" disabled={busy} onClick={() => void withPasskey()} className={OUTLINE + ' disabled:opacity-50'}>
      <Fingerprint size={17} aria-hidden /> {t('auth.login.passkey')}
    </button>
  )

  if (step === 'code') {
    const onlyPasskey = !waiting.totp && waiting.passkey
    return (
      <AuthFrame title={t('auth.code.title')} text={!waiting.code ? t('auth.code.textPasskeyOnly') : onlyPasskey ? t('auth.code.textPasskey') : t('auth.code.text')}>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (code.trim()) void submit()
          }}
        >
          <Problem code={problem} />
          {/* A passkey account with recovery codes left may give one; without any the passkey is the only way on. */}
          {waiting.code && (
            <Input
              label={onlyPasskey ? t('auth.code.recoveryLabel') : t('auth.code.label')}
              value={code}
              onChange={setCode}
              autoComplete="one-time-code"
              autoFocus
              hint={onlyPasskey ? undefined : t('auth.code.hint')}
            />
          )}
          <Remember on={remember} onChange={setRemember} days={methods?.session_days} />
          {waiting.code && <Primary name="signIn" busy={busy}>{t('auth.login.submit')}</Primary>}
          {waiting.passkey && passkeys && passkeyButton}
          <button
            type="button"
            className="w-full text-center text-xs text-muted hover:text-ink"
            onClick={() => {
              void authApi.cancelCode().catch(() => undefined)
              setStep('password')
              setCode('')
              setProblem(null)
            }}
          >
            {t('auth.code.back')}
          </button>
        </form>
      </AuthFrame>
    )
  }

  const providers = methods?.providers ?? []
  // Password sign-in off: only the buttons, the form behind the operator's way in.
  const passwordShown = !methods || methods.password || providers.length === 0 || operatorWay
  return (
    <AuthFrame title={t('auth.login.title')} text={t('auth.login.text')}>
      {!passwordShown && <Problem code={problem} />}
      {passwordShown && (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <Problem code={problem} />
          <Field label={t('account.login')} value={name} onChange={(event) => setName(event.target.value)} autoComplete="username webauthn" maxLength={254} autoFocus />
          <Field label={t('account.password')} value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" />
          <Remember on={remember} onChange={setRemember} days={methods?.session_days} />
          <Primary name="signIn" busy={busy}>{t('auth.login.submit')}</Primary>
          {methods?.forgot && (
            <Link to="/forgot" className="block text-center text-xs text-muted hover:text-ink">
              {t('auth.login.forgot')}
            </Link>
          )}
          {methods && !methods.password && <p className="text-xs text-muted">{t('auth.login.passwordOff')}</p>}
        </form>
      )}
      {passwordShown && (passkeys || providers.length > 0) && <OrLine />}
      <div className="space-y-2.5">
        <ProviderButtons providers={providers} next={next} />
        {passkeys && passkeyButton}
      </div>
      {!passwordShown && (
        <button type="button" onClick={() => setOperatorWay(true)} className="mt-6 block w-full text-center text-xs text-muted hover:text-ink">
          {t('oidc.login.operator')}
        </button>
      )}
    </AuthFrame>
  )
}

type Enrolment = { secret: string; uri: string; qr_svg: string }

/**
 * Right after the password, an account without a second factor sets it up here before it gets anywhere:
 * the QR code and the key for the app, a code to confirm, then the recovery codes, shown once, and "I have them".
 * Only then does the server make the session a full one.
 */
function SecondFactorSetup({ me, next }: { me: Me; next: string }) {
  const { t } = useTranslation()
  const { setMe, signOut } = useAuth()
  const navigate = useNavigate()
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const started = useRef(false)

  useEffect(() => {
    // Once: a second start would draw a new key and the QR code on the page would no longer fit.
    if (started.current) return
    started.current = true
    const work =
      me.session_stage === 'codes'
        ? authApi.setupCodes().then((answer) => setCodes(answer.recovery_codes))
        : api<Enrolment>('/api/v1/auth/totp/begin', { method: 'POST' }).then(setEnrolment)
    work.catch((error) => setProblem(codeOf(error)))
  }, [me.session_stage])

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await work()
    } catch (error) {
      setProblem(codeOf(error))
    } finally {
      setBusy(false)
    }
  }

  const leave = (
    <button type="button" onClick={() => void signOut()} className="mt-3 w-full text-center text-xs text-muted hover:text-ink">
      {t('auth.setup2fa.leave')}
    </button>
  )

  if (codes)
    return (
      <AuthFrame wide title={t('auth.codes.title')} text={t('auth.codes.text')}>
        <Problem code={problem} />
        <RecoveryCodes codes={codes} />
        <div className="mt-4 flex flex-wrap gap-2">
          <KeepCodes codes={codes} account={me.name} />
        </div>
        <div className="mt-4">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setMe(await authApi.setupDone())
                navigate(next, { replace: true })
              })
            }
            className="btn btn-accent h-11 w-full"
          >
            {t('auth.codes.done')}
          </button>
        </div>
      </AuthFrame>
    )

  return (
    <AuthFrame wide title={t('auth.setup2fa.title')} text={t('auth.setup2fa.text')}>
      <Problem code={problem} />
      <div className="grid gap-5 sm:grid-cols-[10rem_1fr]">
        {enrolment ? (
          <img src={'data:image/svg+xml;utf8,' + encodeURIComponent(enrolment.qr_svg)} alt={t('twofactor.qr')} className="h-40 w-40 rounded-xl bg-white p-1" />
        ) : (
          <span className="h-40 w-40 rounded-xl bg-sheet-2" aria-hidden />
        )}
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (!code.trim()) return
            void run(async () => {
              const answer = await api<{ recovery_codes: string[] | null }>('/api/v1/auth/totp/confirm', { method: 'POST', body: { code: code.trim() } })
              setCodes(answer.recovery_codes ?? [])
            })
          }}
        >
          <p className="text-sm text-ink-2">{t('auth.setup2fa.scan')}</p>
          <p className="font-mono text-xs break-all text-muted" data-testid="totp-secret">
            {enrolment ? enrolment.secret.replace(/(.{4})/g, '$1 ').trim() : '…'}
          </p>
          <Input label={t('auth.code.label')} value={code} onChange={setCode} autoFocus autoComplete="one-time-code" />
          <Primary name="codeSubmit" busy={busy}>{t('twofactor.confirm')}</Primary>
        </form>
      </div>
      <p className="mt-5 border-t border-line pt-4 text-xs text-muted">{t('auth.setup2fa.passkeyLater')}</p>
      {leave}
    </AuthFrame>
  )
}

type InviteState = { min_password: number; signed_in_as: string | null; display_name?: string; name?: string; email?: string }

export function InvitePage() {
  const { t } = useTranslation()
  const { token = '' } = useParams()
  const { setMe } = useAuth()
  const navigate = useNavigate()
  const [state, setState] = useState<InviteState | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [values, setValues] = useState<Values>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [methods, setMethods] = useState<Methods | null>(null)

  useEffect(() => {
    api<InviteState>(`/api/v1/invite/${encodeURIComponent(token)}`).then((found) => {
      setState(found)
      // The form starts with what the invitation brings: the display name, a username suggested from it, the address.
      setValues({ displayName: found.display_name ?? '', username: found.name ?? '', email: found.email ?? '' })
    }, () => setInvalid(true))
    authApi.methods().then(setMethods, () => undefined)
  }, [token])

  if (invalid) {
    return (
      <AuthFrame title={t('auth.invite.invalidTitle')}>
        <p className="text-sm text-ink-2">{t('auth.invite.invalidText')}</p>
        <Link to="/login" className={OUTLINE + ' mt-5'}>
          {t('auth.backToLogin')}
        </Link>
      </AuthFrame>
    )
  }
  if (!state) return null

  if (state.signed_in_as) {
    // A link for a new account, opened by somebody signed in already: there is nothing to join.
    return (
      <AuthFrame title={t('auth.invite.title')} text={t('auth.invite.haveAccount', { name: state.signed_in_as })}>
        <Link to="/" className="btn btn-accent h-11 w-full">
          {t('auth.invite.toApp')}
        </Link>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame title={t('auth.invite.title')} text={t('auth.invite.text')}>
      {methods && !methods.password && methods.providers.length === 0 && <p className="text-sm text-ink-2">{t('auth.invite.noWay')}</p>}
      {(!methods || methods.password) && (
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault()
            const wrong = newPasswordProblem(values.newPassword ?? '', values.passwordRepeat ?? '')
            if (wrong) return setProblem(wrong === 'account.passwordMismatch' ? 'password_mismatch' : 'password_too_short')
            setBusy(true)
            setProblem(null)
            try {
              setMe(
                await authApi.acceptInvite(token, {
                  display_name: (values.displayName ?? '').trim(),
                  name: (values.username ?? '').trim(),
                  email: (values.email ?? '').trim(),
                  password: values.newPassword ?? '',
                  password_confirm: values.passwordRepeat ?? '',
                }),
              )
              navigate('/', { replace: true })
            } catch (error) {
              setProblem(codeOf(error))
            } finally {
              setBusy(false)
            }
          }}
        >
          <Problem code={problem} />
          <AccountFields screen="invite" values={values} onChange={setValues} />
          <Primary name="inviteSubmit" busy={busy}>{t('auth.invite.submit')}</Primary>
        </form>
      )}
      {/* Through a sign-in provider: the invitation is the permission for the new account. */}
      {methods && methods.providers.length > 0 && (
        <>
          {methods.password && <OrLine />}
          <ProviderButtons providers={methods.providers} invite={token} />
        </>
      )}
    </AuthFrame>
  )
}

/** "Forgot your password?": the name or the address on record, and the same answer whether there is such an account. */
export function ForgotPage() {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  // Asked beforehand, so that a server without mail says so at once instead of answering a request with a refusal.
  const [off, setOff] = useState(false)
  useEffect(() => {
    let alive = true
    void authApi.methods().then((methods) => alive && setOff(methods.forgot === false), () => undefined)
    return () => {
      alive = false
    }
  }, [])
  if (off) {
    return (
      <AuthFrame title={t('auth.forgot.title')}>
        <p role="status" className="text-sm text-ink-2">
          {t('account.forgotNoMail')}
        </p>
        <Link to="/login" className={OUTLINE + ' mt-5'}>
          {t('auth.backToLogin')}
        </Link>
      </AuthFrame>
    )
  }
  if (sent) {
    return (
      <AuthFrame title={t('auth.forgot.title')}>
        <p role="status" className="text-sm text-ink-2">
          {t('account.forgotSent')}
        </p>
        <Link to="/login" className={OUTLINE + ' mt-5'}>
          {t('auth.backToLogin')}
        </Link>
      </AuthFrame>
    )
  }
  return (
    <AuthFrame title={t('auth.forgot.title')} text={t('auth.forgot.text')}>
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!name.trim()) return setProblem('name_missing')
          setBusy(true)
          setProblem(null)
          try {
            await authApi.forgot(name.trim())
            setSent(true)
          } catch (error) {
            setProblem(codeOf(error))
          } finally {
            setBusy(false)
          }
        }}
      >
        <Problem code={problem} />
        <Field label={t('account.login')} value={name} onChange={(event) => setName(event.target.value)} autoComplete="username" maxLength={254} autoFocus />
        <Primary name="account.forgotSubmit" busy={busy}>{t('account.forgotSubmit')}</Primary>
        <Link to="/login" className="block text-center text-xs text-muted hover:text-ink">
          {t('auth.backToLogin')}
        </Link>
      </form>
    </AuthFrame>
  )
}

type ResetState = { name: string; min_password: number }

/** The page of the link: the person chooses the new password themselves. Nobody is signed in by it; the sign-in follows. */
export function ResetPage() {
  const { t } = useTranslation()
  const { token = '' } = useParams()
  const [state, setState] = useState<ResetState | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    api<ResetState>(`/api/v1/reset/${encodeURIComponent(token)}`).then(setState, () => setInvalid(true))
  }, [token])

  if (invalid) {
    return (
      <AuthFrame title={t('auth.reset.invalidTitle')}>
        <p className="text-sm text-ink-2">{t('auth.reset.invalidText')}</p>
        <Link to="/login" className={OUTLINE + ' mt-5'}>
          {t('auth.backToLogin')}
        </Link>
      </AuthFrame>
    )
  }
  if (done) {
    return (
      <AuthFrame title={t('auth.reset.doneTitle')}>
        <p role="status" className="text-sm text-ink-2">
          {t('auth.reset.doneText')}
        </p>
        <Link to="/login" className="btn btn-accent mt-5 h-11 w-full">
          {t('auth.login.submit')}
        </Link>
      </AuthFrame>
    )
  }
  if (!state) return null
  return (
    <AuthFrame title={t('auth.reset.title')} text={t('auth.reset.text', { name: state.name })}>
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (password !== again) return setProblem('password_mismatch')
          setBusy(true)
          setProblem(null)
          try {
            await api<void>(`/api/v1/reset/${encodeURIComponent(token)}`, { method: 'POST', body: { password, password_confirm: again } })
            setDone(true)
          } catch (error) {
            const found = codeOf(error)
            if (found === 'reset_invalid') setInvalid(true)
            else setProblem(found)
          } finally {
            setBusy(false)
          }
        }}
      >
        <Problem code={problem} />
        <Field label={t(fieldLabel('reset', 'newPassword'))} value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="new-password" autoFocus hints={[t('account.passwordRules')]} />
        <Field label={t('account.passwordRepeat')} value={again} onChange={(event) => setAgain(event.target.value)} type="password" autoComplete="new-password" />
        <Primary name="resetSubmit" busy={busy}>{t('auth.reset.submit')}</Primary>
      </form>
    </AuthFrame>
  )
}

type MailState = { name: string; address: string }
type MailDone = MailState & { old_told: boolean }

/** The page of the link in the mail to a new address: one press confirms it (a mail program that only looks at a link
 * must not do it for the person). Nobody has to be signed in. */
export function MailConfirmPage() {
  const { t } = useTranslation()
  const { token = '' } = useParams()
  const { status } = useAuth()
  const [state, setState] = useState<MailState | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [told, setTold] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    api<MailState>(`/api/v1/email/confirm/${encodeURIComponent(token)}`).then(setState, () => setInvalid(true))
  }, [token])

  const next = status === 'signedIn' ? { to: '/settings', label: t('auth.mail.toAccount') } : { to: '/login', label: t('auth.backToLogin') }
  if (invalid) {
    return (
      <AuthFrame title={t('auth.mail.invalidTitle')}>
        <p className="text-sm text-ink-2">{t('auth.mail.invalidText')}</p>
        <Link to={next.to} className={OUTLINE + ' mt-5'}>
          {next.label}
        </Link>
      </AuthFrame>
    )
  }
  if (done && state) {
    return (
      <AuthFrame title={t('auth.mail.doneTitle')}>
        <p role="status" className="text-sm text-ink-2">
          {t('auth.mail.doneText', { address: state.address })}
          {told && ' ' + t('auth.mail.oldTold')}
        </p>
        <Link to={next.to} className="btn btn-accent mt-5 h-11 w-full">
          {next.label}
        </Link>
      </AuthFrame>
    )
  }
  if (!state) return null
  return (
    <AuthFrame title={t('auth.mail.title')} text={t('auth.mail.text', { name: state.name, address: state.address })}>
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          setBusy(true)
          setProblem(null)
          try {
            const result = await api<MailDone>(`/api/v1/email/confirm/${encodeURIComponent(token)}`, { method: 'POST' })
            setTold(result.old_told === true)
            setDone(true)
          } catch (error) {
            const found = codeOf(error)
            if (found === 'email_link_invalid') setInvalid(true)
            else setProblem(found)
          } finally {
            setBusy(false)
          }
        }}
      >
        <Problem code={problem} />
        <Primary busy={busy}>{t('auth.mail.submit')}</Primary>
      </form>
    </AuthFrame>
  )
}

/** The page of the link in the mail to an address a person forwards documents from: one press confirms it,
 * as with the own mail address (a mail program that only looks at a link must not do it). Nobody has to be signed in. */
export function SenderConfirmPage() {
  const { t } = useTranslation()
  const { token = '' } = useParams()
  const { status } = useAuth()
  const [state, setState] = useState<{ name: string; address: string } | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    intakeApi.senderLink(token).then(setState, () => setInvalid(true))
  }, [token])

  const next = status === 'signedIn' ? { to: '/settings/upload', label: t('auth.mail.toAccount') } : { to: '/login', label: t('auth.backToLogin') }
  if (invalid) {
    return (
      <AuthFrame title={t('intake.confirm.invalidTitle')}>
        <p className="text-sm text-ink-2">{t('intake.confirm.invalidText')}</p>
        <Link to={next.to} className={OUTLINE + ' mt-5'}>
          {next.label}
        </Link>
      </AuthFrame>
    )
  }
  if (done && state) {
    return (
      <AuthFrame title={t('intake.confirm.doneTitle')}>
        <p role="status" className="text-sm text-ink-2">
          {t('intake.confirm.doneText', { address: state.address, name: state.name })}
        </p>
        <Link to={next.to} className="btn btn-accent mt-5 h-11 w-full">
          {next.label}
        </Link>
      </AuthFrame>
    )
  }
  if (!state) return null
  return (
    <AuthFrame title={t('intake.confirm.title')} text={t('intake.confirm.text', { name: state.name, address: state.address })}>
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          setBusy(true)
          setProblem(null)
          try {
            await intakeApi.confirmSender(token)
            setDone(true)
          } catch (error) {
            const found = codeOf(error)
            if (found === 'sender_link_invalid') setInvalid(true)
            else setProblem(found)
          } finally {
            setBusy(false)
          }
        }}
      >
        <Problem code={problem} />
        <Primary busy={busy}>{t('intake.confirm.submit')}</Primary>
      </form>
    </AuthFrame>
  )
}
