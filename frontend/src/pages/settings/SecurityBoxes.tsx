/**
 * My account › Security (plan "Einstellungen", Sicherheit): one card "Sicherheit" as the shared account module lays it
 * out (`PAGES.security`), each part a `Box` in its order (password with when it was changed last, second factor,
 * recovery codes, passkeys, signed-in devices with "sign out everywhere else", the mail of a new sign-in), then
 * nexpaper's own part: the sign-in providers. Since konten 1.4.0 the boxes of the second factor, the recovery codes,
 * the passkeys, the signed-in devices and "These devices still have access" are the module's (`SecurityBoxes`, E70);
 * here only what nexpaper hands in: its calls (`securityCalls`), its account, its error words, the way to a fresh sign-in
 * for an account without a password, loading the account again after a change. The password, the mail of a new sign-in and the providers stay nexpaper's. Until the second
 * factor is set up the server answers nothing else: only its part and the passkeys are shown.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { ApiError, authApi, oidcApi, securityCalls, type Me, type MyProvider } from '../../api/client'
import { AccountButton } from '../../components/AccountButton'
import { confirmOf } from '../../lib/accountButton'
import { errorText } from '../../lib/errors'
import { iso } from '../../lib/say'
import { signInAgain } from '../../lib/signInAgain'
import { useAuth } from '../../state/auth'
import { fieldLabel, FIELDS, newSignInMailHint, PAGES, pageOrder, passwordChanged } from '../../vendor/nexkonten/konten'
import {
  PasskeysBox as ModulePasskeysBox,
  RemainingAccess,
  SecondFactorBoxes,
  SecondFactorOffNotice,
  SessionsBox as ModuleSessionsBox,
  type SecurityAccount,
} from '../../vendor/nexkonten/SecurityBoxes'
import { MyProviders, type MyProviderCalls } from '../../vendor/nexoidc/MyProviders'
import { Box, Button, Card, CheckboxRow, ConfirmDialog, Field, Notice } from '../../vendor/nexui'
import { useAction } from './actions'
import { Outcome } from './Outcome'
import { useAsk } from './useAsk'

/** The parts of Security, top to bottom: the module's in its order, then nexpaper's own (the sign-in providers). */
// eslint-disable-next-line react-refresh/only-export-components
export const SECURITY_PARTS = pageOrder('security', ['providers'])

/** One part of the module's page by its name: its title, hint and buttons. */
const part = (name: string) => PAGES.security.parts.find((entry) => entry.part === name)!

/** What the module's boxes need to know of the own account. */
// eslint-disable-next-line react-refresh/only-export-components
export function securityAccount(me: Me): SecurityAccount {
  return {
    app: 'nexpaper',
    name: me.name,
    // An account without a password sets up no authenticator app (its provider keeps the second factor, konten 1.4.0).
    withPassword: me.sign_in === 'password',
    totp: me.totp,
    factorState: me.factor_state,
    recoveryLeft: me.two_factor_recovery_left,
    factorRequired: Boolean(me.second_factor_required),
    passkeys: me.passkeys,
    passkeysAllowed: me.passkeys_allowed,
    passkeysCanAdd: me.passkeys_can_add !== false,
    operator: me.role === 'operator',
  }
}

/** nexpaper's sentence for an error of a call of the boxes. */
// eslint-disable-next-line react-refresh/only-export-components
export function problemText(error: unknown): string {
  return error instanceof ApiError ? errorText(error.code, error.values) : errorText('internal_error')
}

export function SecurityArea({ me }: { me: Me }) {
  const { t } = useTranslation()
  const { refresh } = useAuth()
  // The codes a first passkey brings are shown once in the box of the recovery codes.
  const [codes, setCodes] = useState<string[] | null>(null)
  const restricted = Boolean(me.second_factor_setup_required)
  const shown = (name: string): boolean => {
    if (name === 'secondFactor' || name === 'passkeys') return true
    if (restricted) return false
    if (name === 'password') return me.sign_in === 'password'
    // The module's box of the second factor brings the one of the recovery codes right after it.
    if (name === 'recoveryCodes') return false
    return true
  }
  return (
    <>
      <SecondFactorOffNotice t={t} on={me.second_factor_off} />
      {!restricted && me.new_password_origin && (
        <RemainingAccess t={t} problem={problemText} calls={securityCalls} onDone={() => void refresh()} byOperator={me.new_password_origin === 'operator'} />
      )}
      <Card id="security" icon="ShieldCheck" title={t(PAGES.security.title)}>
        {restricted && <Notice tone="warn">{t('me.setupFirst')}</Notice>}
        {SECURITY_PARTS.filter(shown).map((name) => {
          switch (name) {
            case 'password':
              return <PasswordBox key={name} changedAt={me.password_changed_at ?? null} />
            case 'secondFactor':
              return <SecondFactor key={name} me={me} codes={codes} onCodes={setCodes} />
            case 'passkeys':
              return <PasskeysBox key={name} me={me} onCodes={setCodes} />
            case 'sessions':
              return <SessionsBox key={name} />
            case 'newSignInMail':
              return <SignInMailRow key={name} me={me} />
            case 'providers':
              return <ProvidersBox key={name} me={me} />
            default:
              return null
          }
        })}
      </Card>
    </>
  )
}

/** The module's part "password": when it was changed last (`passwordChanged`) and "Change password", which opens the
 * module's three fields in a dialog. */
export function PasswordBox({ changedAt }: { changedAt: string | null }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [pw, setPw] = useState({ current: '', next: '', again: '' })
  const [unsent, setUnsent] = useState<string | null>(null)
  const action = useAction()
  const line = passwordChanged(changedAt)
  const close = () => {
    setOpen(false)
    setPw({ current: '', next: '', again: '' })
    setUnsent(null)
  }
  return (
    <Box
      title={t(part('password').title)}
      hint={<span data-testid="password-changed">{t(line.text, { day: line.date ? new Date(line.date).toLocaleDateString(i18n.language) : '' })}</span>}
      testId="password-row"
      actions={<AccountButton name="account.passwordChange" testId="password-change" onClick={() => setOpen(true)} />}
    >
      <Outcome problem={null} done={action.done} />
      {open && (
        <ConfirmDialog
          title={t('account.passwordChange')}
          confirm={confirmOf('resetSubmit', t('me.password.submit'))}
          cancel={t('common.cancel')}
          closeLabel={t('common.close')}
          busy={action.busy}
          error={unsent || action.problem ? errorText((unsent ?? action.problem)!, action.values) : undefined}
          onCancel={close}
          testId="password-form"
          onConfirm={() => {
            // Said here, before anything goes to the server.
            const missing = !pw.current ? 'current_password_missing' : !pw.next ? 'password_missing' : pw.next !== pw.again ? 'password_mismatch' : null
            setUnsent(missing)
            if (missing) return
            void action
              .run(async () => {
                await authApi.password(pw.current, pw.next, pw.again)
              }, t('me.password.done'))
              .then((worked) => worked && close())
          }}
        >
          <Field label={t(FIELDS.currentPassword.label)} type="password" autoComplete="current-password" value={pw.current} onChange={(event) => setPw({ ...pw, current: event.target.value })} />
          <Field label={t(fieldLabel('change', 'newPassword'))} type="password" autoComplete="new-password" hints={[t(FIELDS.newPassword.hint)]} value={pw.next} onChange={(event) => setPw({ ...pw, next: event.target.value })} />
          <Field label={t(FIELDS.passwordRepeat.label)} type="password" autoComplete="new-password" value={pw.again} onChange={(event) => setPw({ ...pw, again: event.target.value })} />
        </ConfirmDialog>
      )}
    </Box>
  )
}

/** The module's parts "secondFactor" and "recoveryCodes": the authenticator app (a setup that waits comes back), then
 * the recovery codes. `codes`/`onCodes`: held by the page, where a first passkey brings codes too. */
export function SecondFactor({ me, codes, onCodes }: { me: Me; codes?: string[] | null; onCodes?: (codes: string[] | null) => void }) {
  const { t, i18n } = useTranslation()
  const { refresh } = useAuth()
  return <SecondFactorBoxes t={t} problem={problemText} language={i18n.language} account={securityAccount(me)} calls={securityCalls} onChanged={refresh} codes={codes} onCodes={onCodes} signInAgain={(error) => signInAgain(error, t)} />
}

/** The module's part "passkeys": the own ones, "Add a passkey" in one window (name and password, then the browser),
 * removing one with the password. A first passkey of an account without codes brings them (`onCodes`, else here). */
export function PasskeysBox({ me, onCodes }: { me: Me; onCodes?: (codes: string[]) => void }) {
  const { t, i18n } = useTranslation()
  const { refresh } = useAuth()
  return <ModulePasskeysBox t={t} problem={problemText} language={i18n.language} account={securityAccount(me)} calls={securityCalls} onChanged={refresh} onCodes={onCodes} signInHref="/settings/sign-in" signInAgain={(error) => signInAgain(error, t)} />
}

/** The module's part "sessions": the browsers where the account is signed in (this one marked, a phone with its symbol,
 * the network it signed in from), sign out one, and "sign out everywhere else" after the module's question. The paired
 * devices and apps stand under Connections, "Geräte". How long a sign-in lasts without use (NEXPAPER_SESSION_DAYS)
 * comes under the list, once the server said it. */
export function SessionsBox() {
  const { t, i18n } = useTranslation()
  const [days, setDays] = useState<number | null>(null)
  useEffect(() => {
    let alive = true
    authApi.methods().then((methods) => alive && typeof methods.session_days === 'number' && setDays(methods.session_days), () => undefined)
    return () => {
      alive = false
    }
  }, [])
  return (
    <ModuleSessionsBox t={t} problem={problemText} language={i18n.language} calls={securityCalls} onEverywhere={authApi.logoutOthers}>
      {days !== null && days > 0 && (
        <p className="m-0 text-xs text-[var(--nexui-text-muted)]" data-testid="session-days">
          {t('me.devices.ends', { count: days })}
        </p>
      )}
    </ModuleSessionsBox>
  )
}

/** The module's part "newSignInMail": the mail and the push of a new sign-in, on from the start. */
function SignInMailRow({ me }: { me: Me }) {
  const { t } = useTranslation()
  const { setMe } = useAuth()
  const action = useAction()
  return (
    <div className="flex flex-col gap-2" data-testid="security-newSignInMail">
      <CheckboxRow
        label={t(part('newSignInMail').title)}
        hint={newSignInMailHint(t(part('newSignInMail').hint), t('me.newSignInMailPush'))}
        checked={me.profile.notify_login !== false}
        disabled={action.busy}
        onChange={(notify_login) => {
          setMe({ ...me, profile: { ...me.profile, notify_login } })
          void action.run(async () => setMe({ ...me, profile: await authApi.preferences({ notify_login }) })).then((worked) => worked || setMe(me))
        }}
      />
      <Outcome problem={action.problem} />
    </div>
  )
}

/** What the box of the sign-in module calls. A constant: the box reads its list again when the calls change. */
const PROVIDER_CALLS: MyProviderCalls<MyProvider> = { mine: oidcApi.mine, link: oidcApi.link, unlink: oidcApi.unlink }

/**
 * nexpaper's own part of Security: the sign-in providers, the box of the shared sign-in module (`MyProviders`, oidc
 * 1.4.0). How the account proves itself before it links (its password, or without one a sign-in at the provider it is
 * linked to) says the server per row; the way back lands here with `?linked=<short name>` or `?error=<code>`. nexpaper
 * asks before it unlinks, and where the provider knows an account with a password by another address, the row offers
 * it. Taking it is a change of address like any other: it needs the own password, and with a mail server the address
 * waits for the link sent to it (then it is not offered again); without one it counts at once, unconfirmed.
 */
function ProvidersBox({ me }: { me: Me }) {
  const { t } = useTranslation()
  const { refresh } = useAuth()
  const [params] = useSearchParams()
  const action = useAction()
  const { ask, dialog } = useAsk()
  const withPassword = me.sign_in === 'password'
  const waits = (address: string) => me.email_pending.toLowerCase() === address.toLowerCase()
  const askTake = (slug: string, address: string, reload: () => Promise<void>) => {
    action.clear()
    ask({
      title: t('me.oidc.takeTitle'),
      text: [t('me.oidc.takeText', { address }), me.mail_links ? t('me.oidc.takeByLink') : '', t('account.confirmWithPassword')].filter(Boolean).join(' '),
      confirm: t('me.oidc.takeAddress'),
      danger: false,
      icon: 'Mail',
      password: true,
      run: async (password) => {
        // Only this may fail in the dialog: once the address is taken, asking for it again would be wrong.
        const taken = await oidcApi.takeAddress(slug, password)
        void action.run(async () => {
          await refresh()
          await reload()
        }, taken.email_pending ? t('me.oidc.addressSent', { address: taken.email_pending }) : t('me.oidc.addressTaken'))
      },
    })
  }
  return (
    <>
      <MyProviders<MyProvider>
        t={t}
        calls={PROVIDER_CALLS}
        problem={problemText}
        linked={params.get('linked')}
        error={params.get('error')}
        askUnlink={(provider) => ({
          title: t('confirm.oidcLink.title'),
          text: t(withPassword ? 'confirm.oidcLink.text' : 'confirm.oidcLink.textProvider', { name: iso(provider.label) }),
          confirm: t('confirm.oidcLink.confirm'),
        })}
        extra={(provider, reload) =>
          provider.linked && provider.address && withPassword && !waits(provider.address)
            ? {
                sub: t('me.oidc.addressOffer', { provider: provider.label, address: provider.address }),
                action: (
                  <Button
                    kind="secondary"
                    size="sm"
                    icon="Mail"
                    busy={action.busy}
                    onClick={() => askTake(provider.slug, provider.address!, reload)}
                  >
                    {t('me.oidc.takeAddress')}
                  </Button>
                ),
              }
            : null
        }
      />
      <Outcome problem={action.problem} done={action.done} values={action.values} />
      {dialog}
    </>
  )
}
