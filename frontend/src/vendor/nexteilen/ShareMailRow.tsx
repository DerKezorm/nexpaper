/**
 * The person's own switch for the mail "X shared Y with you" (plan "Teilen – Modul", decision 8, since 0.1.3): on from
 * the start, each person switches it off for itself. The app keeps the choice where it keeps the account's other
 * notification choices and puts this row on My account › Notifications, among its own; the server asks it through
 * `Store.share_mail`. Where the app shows its notifications as a table of occasions and ways (nexlore, nextasks), it
 * takes only the words (`useShareTexts().mail`).
 *
 * Copied unchanged into frontend/src/vendor/nexteilen/ by bauplaene/teilen/tools/sync.py; changed only there.
 */
import { CheckboxRow } from '../nexui'
import { useShareTexts } from './teilen'

export type ShareMailRowProps = {
  /** The person's choice as the server holds it (true until switched off). */
  checked: boolean
  onChange: (on: boolean) => void
  disabled?: boolean
  /** A sentence of the app instead of the module's hint (no mail server yet, no confirmed address). */
  hint?: string
  testId?: string
}

export function ShareMailRow({ checked, onChange, disabled, hint, testId = 'share-mail' }: ShareMailRowProps) {
  const texts = useShareTexts()
  return (
    <CheckboxRow
      label={texts.mail.label}
      hint={hint ?? texts.mail.hint}
      checked={checked}
      onChange={onChange}
      disabled={disabled}
      testId={testId}
    />
  )
}
