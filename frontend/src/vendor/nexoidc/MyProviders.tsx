/**
 * Since 1.4.0: the box "Sign-in providers" of the own account (My account › Security), one row per active provider with
 * its state and "Link" (secondary) or "Unlink" (danger), as every app with the ui kit had it, now for every account:
 *
 * - an account with a password types it in the dialog, then the browser goes to the provider;
 * - an account without one (it came through a provider) sees the same button; the dialog says that it signs in once
 *   more at the provider it is linked to, and that it then goes on to the new one. The server does both steps
 *   (``linking.py``); the browser only follows the address it is given;
 * - the last way in stays and says so; without anything to confirm with there is no "Link", and the box says why.
 *
 * Which of them applies says the server per row (``linking.overview``: ``only``, ``confirm``, ``confirm_label``); an app
 * decides nothing by itself. The app hands over its words (``t``, namespace ``oidc``), its calls, how it words a failure
 * (``problem``, as for the boxes of konten) and what the address of the page brought back (``linked``, ``error``).
 *
 * Copied unchanged into frontend/src/vendor/nexoidc/ by bauplaene/oidc/tools/sync.py; changed only there.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'

import { Badge, Box, Button, ConfirmDialog, Field, Notice, Row, Rows, useNexuiTexts, type IconName } from '../nexui'
import { OIDC_ACCOUNT_BUTTONS, accountHint, linkQuestion, oidcErrorKey, type MyOidcProvider } from './oidc'

export interface MyProviderCalls<P extends MyOidcProvider = MyOidcProvider> {
  /** ``GET <api>/oidc/me``. */
  mine: () => Promise<P[]>
  /** ``POST <api>/oidc/<slug>/link`` with ``{"password"}`` ("" for an account without one). */
  link: (slug: string, password: string) => Promise<{ url: string }>
  /** ``DELETE <api>/oidc/<slug>/link``. */
  unlink: (slug: string) => Promise<unknown>
}

/** The words of a question before unlinking, for an app that asks one. */
export interface UnlinkQuestion {
  title: string
  text: string
  confirm: string
}

export function MyProviders<P extends MyOidcProvider = MyOidcProvider>({
  t,
  calls,
  problem,
  linked = '',
  error = '',
  askUnlink,
  extra,
  onChanged,
  go = (url) => window.location.assign(url),
  testId = 'my-providers',
}: {
  t: (key: string, values?: Record<string, unknown>) => string
  /** Kept the same between two renders (a constant or ``useMemo``): the box reads the list again when it changes. */
  calls: MyProviderCalls<P>
  /** A failure of a call in the app's words. */
  problem: (error: unknown) => string
  /** ``?linked=<slug>`` of the page's address after a linking. */
  linked?: string | null
  /** ``?error=<code>`` of the page's address; a code the module does not know shows nothing. */
  error?: string | null
  /** Ask before unlinking (nexbooks, nexmix, nexpaper); without it the button unlinks at once. */
  askUnlink?: (provider: P) => UnlinkQuestion
  /** The app's own part of a row (nexpaper: take over the provider's address): a line and a button in front. */
  extra?: (provider: P, reload: () => Promise<void>) => { sub?: ReactNode; action?: ReactNode } | null
  /** After a link was removed, for an app that shows it elsewhere too. */
  onChanged?: () => unknown
  go?: (url: string) => void
  testId?: string
}) {
  const kit = useNexuiTexts()
  const [rows, setRows] = useState<P[]>([])
  const [linking, setLinking] = useState<P | null>(null)
  const [removing, setRemoving] = useState<P | null>(null)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState('')
  const [failed, setFailed] = useState('')
  const [done, setDone] = useState('')
  // What the address brought counts until something is done here.
  const [arrived, setArrived] = useState(true)

  const load = useCallback(async () => {
    const found = await calls.mine()
    setRows(Array.isArray(found) ? found : [])
  }, [calls])
  useEffect(() => {
    let live = true
    calls.mine().then(
      (found) => live && setRows(Array.isArray(found) ? found : []),
      () => live && setRows([]),
    )
    return () => {
      live = false
    }
  }, [calls])

  const errorKey = arrived ? oidcErrorKey(error) : null
  const bad = failed || (errorKey ? t(errorKey) : '')
  const from = arrived && linked ? rows.find((row) => row.slug === linked) : undefined
  const good = done || (from ? t('oidc.account.linkedTo', { name: from.label }) : '')
  if (rows.length === 0 && !bad) return null

  const hint = accountHint(rows)
  const question = linking ? linkQuestion(linking) : null
  const asked = removing && askUnlink ? askUnlink(removing) : null

  function open(row: P) {
    setArrived(false)
    setPassword('')
    setWrong('')
    setFailed('')
    setDone('')
    setLinking(row)
  }

  async function link(row: P) {
    setBusy(true)
    setWrong('')
    try {
      const { url } = await calls.link(row.slug, row.confirm === 'password' ? password : '')
      go(url)
    } catch (found) {
      setWrong(problem(found))
      setBusy(false)
    }
  }

  async function unlink(row: P) {
    setArrived(false)
    setBusy(true)
    setFailed('')
    setDone('')
    try {
      await calls.unlink(row.slug)
      await load()
      setDone(t('oidc.account.unlinkedFrom', { name: row.label }))
      onChanged?.()
    } catch (found) {
      setFailed(problem(found))
    } finally {
      setBusy(false)
      setRemoving(null)
    }
  }

  const button = (name: keyof typeof OIDC_ACCOUNT_BUTTONS, row: P, onClick: () => void) => {
    const spec = OIDC_ACCOUNT_BUTTONS[name]
    return (
      <Button kind={spec.kind} icon={spec.icon as IconName} size={spec.size} disabled={busy} aria-label={`${t(name)}: ${row.label}`} onClick={onClick}>
        {t(name)}
      </Button>
    )
  }

  return (
    <Box title={t('oidc.account.title')} hint={t(hint.key, hint.values)} testId={testId}>
      {bad ? <Notice tone="danger">{bad}</Notice> : good ? <Notice tone="ok">{good}</Notice> : null}
      <Rows label={t('oidc.account.title')}>
        {rows.map((row) => {
          const own = extra?.(row, load) ?? null
          // Without a button the row gets none at all: an empty element would keep its gap.
          const change = row.linked
            ? !row.only && button('oidc.account.unlink', row, () => (askUnlink ? setRemoving(row) : void unlink(row)))
            : row.confirm !== 'none' && button('oidc.account.link', row, () => open(row))
          return (
            <Row
              key={row.slug}
              icon="KeyRound"
              name={row.label}
              badge={<Badge tone={row.linked ? 'on' : 'off'}>{t(row.linked ? 'oidc.account.linked' : 'oidc.account.notLinked')}</Badge>}
              sub={own?.sub}
              note={row.linked && row.only ? t('oidc.account.only', { name: row.label }) : undefined}
              action={
                own?.action || change ? (
                  <span className="flex flex-wrap items-center gap-2">
                    {own?.action}
                    {change}
                  </span>
                ) : undefined
              }
            />
          )
        })}
      </Rows>
      {linking && question && (
        <ConfirmDialog
          title={`${t('oidc.account.link')}: ${linking.label}`}
          text={t(question.key, question.values)}
          confirm={{ label: t('oidc.account.link'), kind: OIDC_ACCOUNT_BUTTONS['oidc.account.link'].kind, icon: OIDC_ACCOUNT_BUTTONS['oidc.account.link'].icon }}
          cancel={t('oidc.admin.cancel')}
          closeLabel={kit.close}
          busy={busy}
          error={wrong || undefined}
          confirmDisabled={question.password && !password}
          onCancel={() => !busy && setLinking(null)}
          onConfirm={() => void link(linking)}
        >
          {question.password && (
            <Field label={t('oidc.account.password')} type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          )}
        </ConfirmDialog>
      )}
      {removing && asked && (
        <ConfirmDialog
          title={asked.title}
          text={asked.text}
          confirm={{ label: asked.confirm, kind: 'danger', icon: OIDC_ACCOUNT_BUTTONS['oidc.account.unlink'].icon }}
          cancel={t('oidc.admin.cancel')}
          closeLabel={kit.close}
          busy={busy}
          onCancel={() => !busy && setRemoving(null)}
          onConfirm={() => void unlink(removing)}
        />
      )}
    </Box>
  )
}
