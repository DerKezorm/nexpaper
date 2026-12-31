/**
 * The way to a fresh sign-in, under the sentence of the refusal that asks for one: a small button per provider of the
 * account, back to this page afterwards (`lib/signInAgain`). Nothing for every other refusal. From the ui kit; the
 * boxes of Security show theirs inside their dialogs (konten 1.5.0).
 */
import { useTranslation } from 'react-i18next'

import { signInAgain } from '../../lib/signInAgain'
import { Button, Buttons } from '../../vendor/nexui'

export function SignInAgain({ refusal }: { refusal: unknown }) {
  const { t } = useTranslation()
  const ways = signInAgain(refusal, t)
  if (ways.length === 0) return null
  return (
    <div className="mt-2" data-testid="sign-in-again">
      <Buttons>
        {ways.map((way) => (
          <Button key={way.key} kind="secondary" icon="LogIn" size="sm" onClick={way.go}>
            {way.label}
          </Button>
        ))}
      </Buttons>
    </div>
  )
}
