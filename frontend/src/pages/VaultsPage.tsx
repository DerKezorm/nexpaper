/**
 * Vaults: one personal vault per person, shared vaults from the operator. Each card shows who may do what; who manages a
 * vault shares it in the dialog "Share" of the shared module teilen (since 1.15.0, `VaultShare.tsx`), and sets its
 * reference field or deletes it under its settings. Whoever only reads or edits a vault leaves it from its card. Below:
 * what others shared one by one, and the open links the person made.
 */
import { FileText, FolderLock, Link2, ListTree, LogOut, Plus, Settings2, Share2, Trash2, Users } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router-dom'

import { ApiError, documentsApi, sharingApi, vaultsApi, type DocumentInfo, type MyLink, type Person, type Vault } from '../api/client'
import { Avatar } from '../components/Avatar'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { useConfirm } from '../components/useConfirm'
import { VaultIcon } from '../components/VaultIcon'
import { VaultShareDialog } from '../components/VaultShare'
import { formatBytes } from '../lib/bytes'
import { shortDate } from '../lib/dates'
import { asAvatarPerson, personName } from '../lib/people'
import { REFERENCE_NAME_MAX } from '../lib/reference'
import { INBOX_CHANGED, iso } from '../lib/say'
import { leaveVault } from '../lib/vaultSharing'
import { useAuth } from '../state/auth'
import { useShareTexts } from '../vendor/nexteilen'
import { Feedback } from './settings/ui'
import { RulesCard } from './settings/SortingCards'

/** A sentence after something was done: handed to the frame's toast by way of the navigation state. */
function useSay() {
  const navigate = useNavigate()
  const location = useLocation()
  return useCallback((notice: string) => navigate(location.pathname + location.search, { replace: true, state: { notice } }), [navigate, location.pathname, location.search])
}

export function VaultsPage() {
  const { t, i18n } = useTranslation()
  /** The module's words of sharing outside its dialog (teilen 0.1.3): "Teilen", "Verlassen". */
  const { terms } = useShareTexts(i18n.language)
  const { me } = useAuth()
  const say = useSay()
  const [vaults, setVaults] = useState<Vault[] | null>(null)
  const [people, setPeople] = useState<Person[]>([])
  const [shared, setShared] = useState<DocumentInfo[]>([])
  const [links, setLinks] = useState<MyLink[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [editing, setEditing] = useState<Vault | null>(null)
  const [sharing, setSharing] = useState<Vault | null>(null)
  const [creating, setCreating] = useState(false)
  const [removing, setRemoving] = useState<Vault | null>(null)
  const { ask, dialog } = useConfirm()
  // "+" beside "Tresore" in the sidebar (the operator's): this page with its dialog for a new shared vault open.
  const arrived = useLocation()
  const wantsNew = Boolean((arrived.state as { create?: unknown } | null)?.create) && me?.role === 'operator'
  useEffect(() => {
    if (wantsNew) setCreating(true)
  }, [wantsNew, arrived.key])

  const load = useCallback(async () => {
    try {
      const [vaultList, everybody, documents, mine] = await Promise.all([vaultsApi.list(), vaultsApi.people(), sharedOneByOne(), sharingApi.myLinks()])
      setVaults(vaultList)
      setPeople(everybody)
      setShared(documents)
      setLinks(mine.filter((l) => l.status === 'active'))
      setProblem(null)
    } catch (error) {
      setProblem(error instanceof ApiError ? error.code : 'internal_error')
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  // Uploads finished, a document filed or deleted: the counts of the cards follow at once.
  useEffect(() => {
    const again = () => void load()
    window.addEventListener(INBOX_CHANGED, again)
    return () => window.removeEventListener(INBOX_CHANGED, again)
  }, [load])

  const personById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people])
  if (!me) return null
  const mineId = me.id
  // Where uploads go: the vault the person chose, or their own when they chose none (or one they lost since).
  const chosen = me.profile.default_vault
  const uploadsTo = (vaults ?? []).some((v) => v.id === chosen && v.my_right !== 'read') ? chosen : (vaults ?? []).find((v) => v.personal_of === mineId)?.id

  /** Withdraws one of the person's links, after asking. */
  const withdraw = (link: MyLink) =>
    ask({
      title: t('confirm.link.title'),
      text: t('confirm.link.text', { title: iso(link.document_title) }),
      confirm: t('confirm.link.confirm'),
      run: async () => {
        await sharingApi.revokeLink(link.document_id, link.id)
        setLinks((current) => current.filter((l) => l.id !== link.id))
        say(t('share.withdrawn'))
      },
    })
  const nameOf = (v: Vault) => (v.personal_of === mineId ? t('vaults.mine') : v.name)
  /** Leaves a vault the person only reads or edits, after asking (one who manages leaves in "Share"). */
  const leave = (v: Vault) =>
    ask({
      title: t('confirm.leaveVault.title', { name: iso(nameOf(v)) }),
      text: t('confirm.leaveVault.text'),
      confirm: terms.leave,
      run: async () => {
        await leaveVault(v.id, mineId)
        say(t('vaults.left', { name: nameOf(v) }))
        void load()
      },
    })

  return (
    <div className="page page-wide space-y-6 pt-6 pb-28 lg:pt-8 lg:pb-12">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('vaults.title')}</h1>
          <p className="max-w-2xl text-sm text-muted">{t('vaults.intro')}</p>
        </div>
        {me.role === 'operator' && (
          <Button variant="soft" size="sm" onClick={() => setCreating(true)}>
            <Plus size={15} aria-hidden /> {t('vaults.create')}
          </Button>
        )}
      </div>

      <Feedback problem={problem} />

      <div className="grid gap-4 md:grid-cols-2 3xl:grid-cols-3">
        {(vaults ?? []).map((v) => {
          const own = v.personal_of === mineId
          const owner = v.personal_of !== null ? personById.get(v.personal_of) : undefined
          return (
            <section key={v.id} className="card p-5" aria-label={own ? t('vaults.mine') : v.name}>
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent">
                  <VaultIcon icon={v.icon} size={20} />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-xl font-semibold">{own ? t('vaults.mine') : v.name}</h2>
                  <p className="text-sm text-muted">
                    {v.personal_of !== null ? (own ? t('vaults.personalMine') : t('vaults.personalOf', { name: owner ? personName(owner) : v.name })) : t('vaults.shared')} ·{' '}
                    {t('vaults.documents', { count: v.documents, n: v.documents.toLocaleString(i18n.language) })} · {formatBytes(v.size, i18n.language, 1000)}
                  </p>
                </div>
                {v.my_right === 'manage' && (
                  <>
                    <button type="button" onClick={() => setSharing(v)} className="rounded-full p-2 text-muted hover:bg-sheet-2 hover:text-ink" aria-label={`${terms.share}: ${nameOf(v)}`} title={terms.share}>
                      <Share2 size={17} />
                    </button>
                    <button type="button" onClick={() => setEditing(v)} className="rounded-full p-2 text-muted hover:bg-sheet-2 hover:text-ink" aria-label={`${t('vaults.settings')}: ${nameOf(v)}`} title={t('vaults.settings')}>
                      <Settings2 size={17} />
                    </button>
                  </>
                )}
              </div>
              <ul className="mt-4 space-y-1.5">
                {v.members.map((m) => (
                  <li key={m.user_id} className="flex items-center gap-2.5 text-sm">
                    <Avatar person={asAvatarPerson({ id: m.user_id, name: m.name, display_name: m.display_name })} size={24} />
                    <span className="flex-1">{m.user_id === mineId ? t('vaults.you') : m.display_name || m.name}</span>
                    <span className="rounded-full bg-sheet-2 px-2 py-0.5 text-xs font-semibold text-ink-2">{t(`rights.${m.right}.name`)}</span>
                  </li>
                ))}
              </ul>
              {/* The vault's own name for the reference field, or that it is hidden (#13): only when not the default. */}
              {(v.reference_name || v.reference_hidden) && (
                <p className="mt-3 text-xs text-muted" data-testid="reference-note">
                  {v.reference_hidden ? t('reference.vault.cardHidden', { name: iso(v.reference_name || t('docs.fields.reference')) }) : t('reference.vault.cardName', { name: iso(v.reference_name ?? '') })}
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
                <Link to="/" className="text-sm font-semibold text-accent">
                  {t('vaults.viewDocuments')}
                </Link>
                {!own && v.my_right !== 'manage' && (
                  <button type="button" onClick={() => leave(v)} className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink" aria-label={`${terms.leave}: ${nameOf(v)}`}>
                    <LogOut size={14} aria-hidden /> {terms.leave}
                  </button>
                )}
                {v.id === uploadsTo && <span className="ml-auto text-xs text-muted">{t('vaults.defaultHint')}</span>}
              </div>
            </section>
          )
        })}
      </div>

      {shared.length > 0 && (
        <section>
          <h2 className="mb-2 flex items-center gap-2 px-1 text-xs font-bold tracking-wide text-muted uppercase">
            <Users size={14} aria-hidden /> {t('vaults.sharedWithMe')}
          </h2>
          <ul className="card divide-y divide-line p-0">
            {shared.map((d) => (
              <li key={d.id}>
                <Link to={`/dokument/${d.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sheet-2/60">
                  <span className="flex h-12 w-9 shrink-0 items-center justify-center rounded-[3px] bg-white text-muted shadow-[0_1px_3px_rgb(0_0_0/0.18)]">
                    <FileText size={16} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block truncate font-semibold">{d.title}</span>
                    <span className="text-muted">
                      {t('vaults.sharedBy', {
                        owner: d.owner ? personName(d.owner) : '?',
                        sender: d.sender?.name ?? t('vaults.noSender'),
                        date: d.date ? shortDate(d.date, i18n.language) : '',
                      })}
                    </span>
                  </span>
                  {/* The right is a fact about the document, not something to press: a pill like the members' on the cards. */}
                  <span title={t(`rights.${d.my_right}.text`)} className="shrink-0 rounded-full bg-sheet-2 px-2 py-0.5 text-xs font-semibold text-ink-2">
                    {t(`vaults.myRight.${d.my_right}`)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {links.length > 0 && (
        <section>
          <h2 className="mb-2 flex items-center gap-2 px-1 text-xs font-bold tracking-wide text-muted uppercase">
            <Link2 size={14} aria-hidden /> {t('vaults.openLinks')}
          </h2>
          <ul className="card divide-y divide-line p-0">
            {links.map((l) => (
              <li key={l.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                <Link2 size={16} className="text-accent" aria-hidden />
                <span className="flex-1">
                  <span className="block font-semibold">{t('vaults.linkFor', { title: l.document_title, to: l.recipient })}</span>
                  <span className="text-muted">{t('vaults.linkMeta', { until: shortDate(l.until, i18n.language), count: l.opened_count })}</span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => withdraw(l)}>
                  {t('vaults.withdraw')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* The rules of the vaults the person manages; the operator's for the whole server are under Settings. */}
      <RulesCard />

      <p className="text-xs text-muted">{t('vaults.note')}</p>
      <Link to="/ordnung" className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent">
        <ListTree size={15} aria-hidden /> {t('order.link')}
      </Link>
      {dialog}

      {sharing && (
        <VaultShareDialog
          vaultId={sharing.id}
          name={nameOf(sharing)}
          onClose={() => setSharing(null)}
          onChange={() => void load()}
          onLeave={() => {
            say(t('vaults.left', { name: nameOf(sharing) }))
            void load()
          }}
        />
      )}
      {editing && !removing && (
        <VaultSettings
          vault={editing}
          title={nameOf(editing)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            say(t('vaults.settingsSaved'))
            void load()
          }}
          onDelete={editing.personal_of === null ? () => setRemoving(editing) : undefined}
        />
      )}
      {removing && (
        <Remove
          vault={removing}
          vaults={vaults ?? []}
          mineId={mineId}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            setRemoving(null)
            setEditing(null)
            say(t('vaults.deleted', { name: removing.name }))
            void load()
          }}
        />
      )}
      {creating && (
        <Create
          onClose={() => setCreating(false)}
          onCreated={(name) => {
            setCreating(false)
            say(t('vaults.created', { name }))
            void load()
          }}
        />
      )}
    </div>
  )
}

/** The documents others shared with the person one by one, all of them (the server filters, page by page). */
async function sharedOneByOne(): Promise<DocumentInfo[]> {
  const found: DocumentInfo[] = []
  let after = 0
  for (let page = 0; page < 20; page += 1) {
    const answer = await documentsApi.list({ via_share: true, after, limit: 500 })
    found.push(...answer.items)
    if (answer.next === null) break
    after = answer.next
  }
  return found
}

/** The settings of a vault, for who manages it: its reference field (#13: its name and whether it shows, for the own
 * vault too; sent only when changed) and, for a shared vault, "Delete vault". Who is in it is shared in "Share". */
function VaultSettings({ vault, title, onClose, onSaved, onDelete }: { vault: Vault; title: string; onClose: () => void; onSaved: () => void; onDelete?: () => void }) {
  const { t } = useTranslation()
  const [problem, setProblem] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, unknown>>({})
  const [busy, setBusy] = useState(false)
  const [referenceName, setReferenceName] = useState(vault.reference_name ?? '')
  const [referenceHidden, setReferenceHidden] = useState(!!vault.reference_hidden)
  /** The reference field as it changed, as the server takes it; null when nothing changed. */
  const referenceChange = () => {
    const change: { reference_name?: string; reference_hidden?: boolean } = {}
    const name = referenceName.replace(/\s+/g, ' ').trim()
    if (name !== (vault.reference_name ?? '')) change.reference_name = name
    if (referenceHidden !== !!vault.reference_hidden) change.reference_hidden = referenceHidden
    return Object.keys(change).length ? change : null
  }
  const save = async () => {
    const change = referenceChange()
    if (!change) return onClose()
    setBusy(true)
    setProblem(null)
    try {
      await vaultsApi.change(vault.id, change)
      onSaved()
    } catch (error) {
      // The server says `invalid_name` for the field's name too; here it is said for that name, not the vault's.
      const code = error instanceof ApiError ? error.code : 'internal_error'
      setProblem(code === 'invalid_name' ? 'invalid_reference_name' : code)
      setValues(error instanceof ApiError ? error.values : {})
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={t('vaults.settingsTitle', { name: title })} onClose={onClose}>
      <section className="space-y-2 rounded-2xl border border-line p-4 text-sm" aria-label={t('reference.vault.title')} data-testid="reference-settings">
        <h3 className="font-semibold">{t('reference.vault.title')}</h3>
        <p className="text-xs text-ink-2">{t('reference.vault.text')}</p>
        <label className="block">
          <span className="text-xs font-semibold">{t('reference.vault.name')}</span>
          <input
            value={referenceName}
            maxLength={REFERENCE_NAME_MAX}
            onChange={(e) => setReferenceName(e.target.value)}
            placeholder={t('docs.fields.reference')}
            aria-label={t('reference.vault.name')}
            className="input mt-1"
          />
        </label>
        <p className="text-xs text-muted">{t('reference.vault.nameHint')}</p>
        <label className="flex items-start gap-2.5">
          <input type="checkbox" checked={referenceHidden} onChange={(e) => setReferenceHidden(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" />
          <span>
            <span className="block font-semibold">{t('reference.vault.hide')}</span>
            <span className="block text-xs text-ink-2">{t('reference.vault.hideHint')}</span>
          </span>
        </label>
      </section>
      <div className="mt-4">
        <Feedback problem={problem} values={values} />
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        {/* Only a shared vault goes; a personal one goes with its person. */}
        {onDelete && (
          <button type="button" onClick={onDelete} className="btn btn-ghost mr-auto text-bad">
            <Trash2 size={15} aria-hidden /> {t('vaults.delete')}
          </button>
        )}
        <Button variant="line" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button variant="primary" onClick={() => void save()} disabled={busy}>
          {t('common.save')}
        </Button>
      </div>
    </Dialog>
  )
}

/** Deletes a shared vault, after asking. Documents in it (the trash included) go to another vault the person may add to;
 * the card counts only those outside the trash, so a 409 ``vault_not_empty`` shows the choice as well. */
function Remove({ vault, vaults, mineId, onClose, onRemoved }: { vault: Vault; vaults: Vault[]; mineId: number; onClose: () => void; onRemoved: () => void }) {
  const { t } = useTranslation()
  // Where documents may go: any other vault the person may add to, their own first (the list comes in that order).
  const targets = vaults.filter((v) => v.id !== vault.id && v.my_right !== 'read')
  const [holds, setHolds] = useState(vault.documents > 0)
  const [target, setTarget] = useState<number | null>(targets[0]?.id ?? null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const stuck = holds && target === null
  const go = async () => {
    if (busy || stuck) return
    setBusy(true)
    setProblem(null)
    try {
      await vaultsApi.remove(vault.id, holds ? target : null)
      onRemoved()
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'internal_error'
      // Only documents in its trash: now the choice where they go.
      if (code === 'vault_not_empty' && !holds) setHolds(true)
      else setProblem(code)
      setBusy(false)
    }
  }
  return (
    <Dialog title={t('vaults.deleteTitle', { name: vault.name })} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void go()
        }}
      >
        <p className="text-sm text-ink-2">{t('vaults.deleteText')}</p>
        {holds &&
          (targets.length > 0 ? (
            <label className="block text-sm">
              <span className="font-semibold">{t('vaults.deleteMove')}</span>
              <select value={target ?? ''} onChange={(e) => setTarget(Number(e.target.value))} className="input mt-1">
                {targets.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.personal_of === mineId ? t('vaults.mine') : v.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p role="alert" className="text-sm text-bad">
              {t('vaults.deleteNowhere')}
            </p>
          ))}
        <Feedback problem={problem} />
        <div className="flex justify-end gap-2">
          <button type="button" data-autofocus="" onClick={onClose} className="btn btn-ghost">
            {t('common.cancel')}
          </button>
          <button type="submit" disabled={busy || stuck} className="btn btn-danger">
            {busy ? '…' : t('vaults.deleteConfirm')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** A shared vault, for the operator. */
function Create({ onClose, onCreated }: { onClose: () => void; onCreated: (name: string) => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const create = async () => {
    if (!name.trim()) return
    setBusy(true)
    setProblem(null)
    try {
      const made = await vaultsApi.create(name.trim(), 'folder')
      onCreated(made.name)
    } catch (error) {
      setProblem(error instanceof ApiError ? error.code : 'internal_error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title={t('vaults.createTitle')} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void create()
        }}
      >
        <p className="-mt-2 mb-4 text-sm text-ink-2">{t('vaults.createText')}</p>
        <label className="text-sm">
          <span className="font-semibold">{t('vaults.nameLabel')}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t('vaults.namePlaceholder')} className="input mt-1" autoFocus />
        </label>
        <div className="mt-3">
          <Feedback problem={problem} />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="line" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !name.trim()}>
            <FolderLock size={16} aria-hidden /> {t('vaults.createButton')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
