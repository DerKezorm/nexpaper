/**
 * "Really?" in the settings, from the ui kit (`ConfirmDialog`, plan "Einstellungen" E31): `ask` opens the dialog with
 * what to say and what to do, `dialog` is put in the card once. It works as the app's own `useConfirm` does elsewhere:
 * one click, one request; a refusal of the server stays in the dialog with its sentence; when it works, the dialog
 * closes, and one that asks for a fresh sign-in brings the button to the provider. Where the server asks for the own password again, the field is the account module's ("Passwort").
 */
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ApiError } from '../../api/client'
import { errorText } from '../../lib/errors'
import { signInAgain } from '../../lib/signInAgain'
import { FIELDS } from '../../vendor/nexkonten/konten'
import { ConfirmDialog, Field, type IconLike } from '../../vendor/nexui'
import { SignInAgain } from './SignInAgain'

export type AskOptions = {
  title: string
  text: ReactNode
  /** The words on the button that does it. */
  confirm: string
  /** Red (`danger`) when it removes or ends something; on from the start. */
  danger?: boolean
  /** The symbol of that button; `Trash2` for a danger, else `Check`. */
  icon?: IconLike
  /** The own password again, where the server asks for it. */
  password?: boolean
  /** More between the text and the buttons. */
  children?: ReactNode
  /** False: Escape and a click beside it leave the dialog open. */
  dismissable?: boolean
  run: (password: string) => Promise<void>
}

// eslint-disable-next-line react-refresh/only-export-components
function Asking({ options, onDone }: { options: AskOptions; onDone: () => void }) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<{ code: string; values?: Record<string, unknown> } | null>(null)
  const problem = refusal && errorText(refusal.code, refusal.values)
  // Where it takes a fresh sign-in, the sentence stands with the button to the provider under it.
  const again = refusal !== null && signInAgain(refusal, t).length > 0
  const sent = useRef(false)
  const danger = options.danger ?? true
  const go = async () => {
    if (sent.current) return
    sent.current = true
    setBusy(true)
    setRefusal(null)
    try {
      await options.run(password)
      onDone()
    } catch (error) {
      setRefusal(error instanceof ApiError ? error : { code: 'internal_error' })
      sent.current = false
      setBusy(false)
    }
  }
  return (
    <ConfirmDialog
      title={options.title}
      text={options.text}
      confirm={{ label: options.confirm, kind: danger ? 'danger' : 'primary', icon: options.icon ?? (danger ? 'Trash2' : 'Check') }}
      cancel={t('common.cancel')}
      closeLabel={t('common.close')}
      busy={busy}
      error={again ? undefined : problem}
      confirmDisabled={Boolean(options.password) && !password}
      dismissable={options.dismissable}
      onCancel={onDone}
      onConfirm={() => void go()}
    >
      {options.children}
      {options.password && (
        <Field label={t(FIELDS.password.label)} type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
      )}
      {again && (
        <div>
          <p role="alert" className="m-0 text-sm leading-5 text-[var(--nexui-danger)]">
            {problem}
          </p>
          <SignInAgain refusal={refusal} />
        </div>
      )}
    </ConfirmDialog>
  )
}

export function useAsk() {
  const [options, setOptions] = useState<AskOptions | null>(null)
  const count = useRef(0)
  const [number, setNumber] = useState(0)
  const ask = useCallback((next: AskOptions) => {
    count.current += 1
    setNumber(count.current)
    setOptions(next)
  }, [])
  const dialog = options ? <Asking key={number} options={options} onDone={() => setOptions(null)} /> : null
  return { ask, dialog }
}
