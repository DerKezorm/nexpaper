/**
 * The dialog "Share …", the same in every nex app (plan "Teilen – Modul", decisions 1 to 7), built only from the ui
 * kit. From the top:
 *
 * - a search field (name or address) over the row of every account of the server, each a picture with its name to
 *   tap; the search narrows the row (a word at the start of a word of the name), an address asks the server for the
 *   one account with exactly it (the answer never names an address). Whoever has access already is grey with a tick;
 * - "Access" (`Segment`, only when the thing offers more than one level): the level a tapped person gets;
 * - the app's short hint under the title where it gives one (`hint`, since 0.1.2: what the people see, what stays
 *   one's own);
 * - "Has access": the owner on top, then each person with picture, name, its level (to change) and "Remove", and
 *   under it the app's switches of that share where it has some (since 0.1.2: nexdiary's values and notes); the
 *   asking person's own row only reads ("You", its level) and offers "Leave" where the server says it may (since 0.1.1:
 *   in a thing without an owner the asking person is among the people; the last manager stays, see `me.leave_refused`);
 * - the hint that the operator invites new people under Settings › Server › Accounts, for an operator with the link;
 * - where the app switches it on: "Link for guests" (create, copy, last day, revoke, new address), with the app's own
 *   sentence of what a guest gets where it gives one (`guestText`, since 0.1.4);
 * - "Done".
 *
 * Every change goes to the server at once and the dialog shows its answer: what stands there is what the server holds.
 * One change at a time; a failed one shows its reason and the server's state again.
 *
 * The app hands over how it calls its server (`request`), where the routes are (`base`), the thing (`kind`, `id`,
 * `name`) and where its accounts page is (`accountsHref`). The words come with the module (de, en, fr) in the kit's
 * language (`NexuiLanguage`, else the page's), with the operator's own words over them (ui 1.4.0, `ownTexts`).
 *
 * Copied unchanged into frontend/src/vendor/nexteilen/ by bauplaene/teilen/tools/sync.py; changed only there.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  Avatar,
  Badge,
  Button,
  Buttons,
  Checkbox,
  ConfirmDialog,
  CopyRow,
  Dialog,
  Field,
  Notice,
  Row,
  Rows,
  Segment,
  SelectField,
  TextLink,
  iconOf,
  useKitLanguage,
  useNexuiTexts,
} from '../nexui'
import {
  fillShare,
  filterPeople,
  looksLikeAddress,
  makeShareApi,
  optionWord,
  problemCode,
  type ShareLevel,
  type SharePerson,
  type ShareRequest,
  type ShareTexts,
  type Sharing,
  useShareTexts,
} from './teilen'

export type ShareDialogProps = {
  /** The app's kind of thing (`calendar`, `space`, `address_book`). */
  kind: string
  id: number | string
  /** The thing's name, for the title until the server answers. */
  name: string
  /** A short sentence of the app under the title (since 0.1.2): what the people see, what stays one's own. */
  hint?: string
  /** The app's sentence under "Link for guests" (since 0.1.4): what a guest can do with the link, where the module's
   * "can read" says too little (nexdesign: all pages, download). Else the module's sentence. */
  guestText?: string
  /** The app's client (its headers, its errors). */
  request: ShareRequest
  /** Where the routes are mounted (`/api/sharing`). */
  base?: string
  /** The operator's page of the accounts (`/settings/accounts`). */
  accountsHref?: string
  language?: string
  onClose: () => void
  /** After every change the server took (the app refreshes its list). */
  onChange?: (sharing: Sharing) => void
  /** After the asking person left the thing through "Leave" (the app takes it out of its lists, goes elsewhere); the
   * dialog closes itself right after (since 0.1.1). */
  onLeave?: () => void
  testId?: string
}

/** How long the search waits after the last key before it asks the server for an address. */
export const ADDRESS_DELAY = 300

function today(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function PersonTile({ person, has, onPick, texts, busy }: { person: SharePerson; has: boolean; onPick: () => void; texts: ShareTexts; busy: boolean }) {
  const { Icon } = iconOf('Check')
  return (
    <li className="m-0 flex w-[76px] flex-none list-none">
      <button
        type="button"
        onClick={onPick}
        disabled={has || busy}
        aria-label={fillShare(has ? texts.added : texts.add, { name: person.name })}
        data-state={has ? 'has' : 'open'}
        data-testid="share-person"
        className={`relative flex w-full cursor-pointer flex-col items-center gap-1 rounded-[12px] border-0 bg-transparent p-1.5 text-[var(--nexui-text)] [font-family:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--nexui-accent)] not-disabled:hover:bg-[var(--nexui-surface-hover)] disabled:cursor-default${has ? ' opacity-50' : ''}`}
      >
        <span className="relative inline-flex">
          <Avatar src={person.picture} letter={person.letter} hue={person.hue} color={person.color} size={48} />
          {has && (
            <span aria-hidden className="absolute -right-1 -bottom-1 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-solid border-[var(--nexui-surface)] bg-[var(--nexui-accent)] text-white" data-part="tick">
              <Icon className="h-3 w-3" strokeWidth={3} />
            </span>
          )}
        </span>
        <span className="m-0 line-clamp-2 w-full text-center text-xs leading-4 [overflow-wrap:anywhere]" data-part="name">
          {person.name}
        </span>
      </button>
    </li>
  )
}

export function ShareDialog({ kind, id, name, hint, guestText, request, base = '/api/sharing', accountsHref = '/settings/accounts', language, onClose, onChange, onLeave, testId = 'share-dialog' }: ShareDialogProps) {
  const texts = useShareTexts(language)
  const kit = useNexuiTexts()
  const kitLanguage = useKitLanguage()
  const wordsIn = language ?? kitLanguage
  const api = useMemo(() => makeShareApi(request, base), [request, base])
  const [sharing, setSharing] = useState<Sharing | null>(null)
  const [people, setPeople] = useState<SharePerson[]>([])
  const [problem, setProblem] = useState('')
  const [failed, setFailed] = useState(false)
  const [search, setSearch] = useState('')
  const [asked, setAsked] = useState<{ address: string; people: SharePerson[] } | null>(null)
  const [level, setLevel] = useState<ShareLevel | null>(null)
  const [busy, setBusy] = useState(false)
  const [untilDay, setUntilDay] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const running = useRef(false)

  const said = useCallback((error: unknown) => {
    const code = problemCode(error)
    return (texts.error as Record<string, string>)[code] ?? texts.error.unknown
  }, [texts])

  useEffect(() => {
    let live = true
    api.sharing(kind, id).then(
      (answer) => {
        if (!live) return
        setSharing(answer)
        setUntilDay(Boolean(answer.guest.link?.expires_on))
      },
      (error: unknown) => {
        if (!live) return
        setFailed(true)
        setProblem(said(error))
      },
    )
    api.people().then((answer) => live && setPeople(answer), () => undefined)
    return () => {
      live = false
    }
  }, [api, kind, id, said])

  // An address asks the server for the one account with exactly it (after a pause, never for every key).
  const address = looksLikeAddress(search) ? search.trim() : ''
  useEffect(() => {
    if (!address) return
    let live = true
    const timer = window.setTimeout(() => {
      api.byAddress(address).then(
        (answer) => live && setAsked({ address, people: answer }),
        () => live && setAsked({ address, people: [] }),
      )
    }, ADDRESS_DELAY)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [api, address])

  const act = async (action: () => Promise<Sharing>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem('')
    try {
      const answer = await action()
      setSharing(answer)
      onChange?.(answer)
    } catch (error) {
      setProblem(said(error))
      // What the server holds now, whatever happened on the way.
      api.sharing(kind, id).then(setSharing, () => undefined)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  // Leaving ends the access: no answer of the dialog any more, the app takes the thing away and the dialog closes.
  const leave = async (me: number | string) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem('')
    try {
      await api.leave(kind, id, me)
      setLeaving(false)
      onLeave?.()
      onClose()
    } catch (error) {
      setLeaving(false)
      setProblem(said(error))
      api.sharing(kind, id).then(setSharing, () => undefined)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const title = fillShare(texts.title, { name: sharing?.thing.name ?? name })
  const chosen: ShareLevel | null = sharing ? (level && sharing.levels.includes(level) ? level : sharing.default_level) : null
  const access = new Set((sharing?.people ?? []).map((row) => String(row.person.id)))
  if (sharing?.owner) access.add(String(sharing.owner.id))
  // The answer for the address in the field (an older one stays out); null while none is asked or it is on its way.
  const found = address && asked?.address === address ? asked.people : null
  const row = found ?? filterPeople(people, search)
  const levelWords = texts.levels as Record<ShareLevel, string>
  const isMe = (person: SharePerson) => sharing !== null && String(person.id) === String(sharing.me.id)
  const others = (sharing?.people ?? []).filter((share) => !isMe(share.person))
  const mine = sharing?.people.find((share) => isMe(share.person)) ?? null
  const switches = sharing?.options ?? []
  const stays = sharing?.me.leave_refused === 'share_last_manager' ? texts.staysLastManager : sharing?.me.leave_refused === 'share_alone' ? texts.staysAlone : undefined

  return (
    <Dialog title={title} onClose={onClose} closeLabel={kit.close} testId={testId}>
      <div className="flex flex-col gap-5">
        {hint && (
          <p className="m-0 text-sm leading-5 text-[var(--nexui-text-muted)]" data-testid="share-hint">
            {hint}
          </p>
        )}
        {problem && (
          <Notice tone="danger" testId="share-problem">
            {problem}
          </Notice>
        )}
        {!sharing && !failed && <p className="m-0 text-sm leading-5 text-[var(--nexui-text-muted)]">{texts.loading}</p>}
        {sharing && chosen && (
          <>
            <div className="flex flex-col gap-3">
              <Field label={texts.search} placeholder={texts.searchPlaceholder} value={search} onChange={(event) => setSearch(event.target.value)} type="search" autoComplete="off" data-testid="share-search" />
              {people.length === 0 && !address ? (
                <p className="m-0 text-sm leading-5 text-[var(--nexui-text-muted)]" data-testid="share-alone">
                  {texts.alone}
                </p>
              ) : row.length === 0 ? (
                <p className="m-0 text-sm leading-5 text-[var(--nexui-text-muted)]" data-testid="share-nobody">
                  {address ? (found ? texts.nobodyAddress : texts.loading) : texts.nobody}
                </p>
              ) : (
                <ul aria-label={texts.people} className="m-0 flex max-h-[13rem] flex-wrap gap-1 overflow-y-auto p-0" data-testid="share-people">
                  {row.map((person) => (
                    <PersonTile
                      key={String(person.id)}
                      person={person}
                      has={access.has(String(person.id))}
                      busy={busy}
                      texts={texts}
                      onPick={() => void act(() => api.setLevel(kind, id, person.id, chosen))}
                    />
                  ))}
                </ul>
              )}
              {sharing.levels.length > 1 && (
                <Segment
                  label={texts.level}
                  hints={[texts.levelHint, (texts.levelHints as Record<ShareLevel, string>)[chosen]]}
                  options={sharing.levels.map((value) => ({ value, label: levelWords[value], testId: `share-level-${value}` }))}
                  value={chosen}
                  onChange={(value) => setLevel(value)}
                  testId="share-level"
                />
              )}
            </div>

            <section className="flex flex-col gap-1" aria-label={texts.hasAccess}>
              <h3 className="m-0 text-xs leading-4 font-semibold text-[var(--nexui-text-muted)]">{texts.hasAccess}</h3>
              <Rows label={texts.hasAccess} testId="share-access">
                {sharing.owner && (
                  <Row
                    lead={<Avatar src={sharing.owner.picture} letter={sharing.owner.letter} hue={sharing.owner.hue} color={sharing.owner.color} />}
                    name={sharing.owner.name}
                    badge={
                      <>
                        <Badge tone="accent">{texts.owner}</Badge>
                        {isMe(sharing.owner) && <Badge tone="off">{texts.you}</Badge>}
                      </>
                    }
                    testId="share-owner"
                  />
                )}
                {mine && (
                  // One's own row only reads: nobody changes its own level or removes itself here (share_self); it
                  // leaves where the server says it may, else the row says why it stays.
                  <Row
                    lead={<Avatar src={mine.person.picture} letter={mine.person.letter} hue={mine.person.hue} color={mine.person.color} />}
                    name={mine.person.name}
                    badge={
                      <>
                        <Badge tone="accent">{texts.you}</Badge>
                        <Badge tone="off">{levelWords[mine.level]}</Badge>
                      </>
                    }
                    action={
                      sharing.me.may_leave ? (
                        <Button kind="secondary" size="sm" icon="LogOut" disabled={busy} onClick={() => setLeaving(true)} testId="share-leave">
                          {texts.leave}
                        </Button>
                      ) : undefined
                    }
                    note={sharing.me.may_leave ? undefined : stays}
                    testId="share-me"
                  />
                )}
                {others.map((share) => (
                  <Row
                    key={String(share.person.id)}
                    lead={<Avatar src={share.person.picture} letter={share.person.letter} hue={share.person.hue} color={share.person.color} />}
                    name={share.person.name}
                    badge={sharing.levels.length > 1 ? undefined : <Badge tone="off">{levelWords[share.level]}</Badge>}
                    action={
                      <div className="flex flex-wrap items-center gap-2">
                        {sharing.levels.length > 1 && (
                          // The field's name only for readers: the row already names the person.
                          <div className="relative w-[10rem] [&_label]:sr-only">
                            <SelectField
                              label={fillShare(texts.levelOf, { name: share.person.name })}
                              value={share.level}
                              disabled={busy}
                              options={sharing.levels.map((value) => ({ value, label: levelWords[value] }))}
                              onChange={(event) => void act(() => api.setLevel(kind, id, share.person.id, event.target.value as ShareLevel))}
                              data-testid="share-row-level"
                            />
                          </div>
                        )}
                        <Button kind="secondary" size="sm" icon="UserX" disabled={busy} onClick={() => void act(() => api.remove(kind, id, share.person.id))} aria-label={fillShare(texts.removeName, { name: share.person.name })} testId="share-remove">
                          {texts.remove}
                        </Button>
                      </div>
                    }
                    note={
                      switches.length > 0 ? (
                        // The app's switches of this one share: each goes to the server at once, the level stays.
                        <span role="group" aria-label={fillShare(texts.optionsOf, { name: share.person.name })} className="flex flex-wrap gap-x-5 gap-y-1 pt-1" data-testid="share-row-options">
                          {switches.map((option) => (
                            <Checkbox
                              key={option.key}
                              label={optionWord(option, wordsIn)}
                              checked={share.options?.[option.key] ?? option.default}
                              disabled={busy}
                              onChange={(on) => void act(() => api.setLevel(kind, id, share.person.id, share.level, { [option.key]: on }))}
                              testId={`share-option-${option.key}`}
                            />
                          ))}
                        </span>
                      ) : undefined
                    }
                    testId="share-row"
                  />
                ))}
              </Rows>
              {others.length === 0 && (
                <p className="m-0 text-sm leading-5 text-[var(--nexui-text-muted)]" data-testid="share-only-you">
                  {texts.onlyYou}
                </p>
              )}
            </section>

            <p className="m-0 text-sm leading-5 text-[var(--nexui-text-muted)]" data-testid="share-invite">
              {texts.invite}{' '}
              {sharing.me.operator && (
                <TextLink href={accountsHref} testId="share-invite-link">
                  {texts.inviteLink}
                </TextLink>
              )}
            </p>

            {sharing.guest.offered && (
              <section className="flex flex-col gap-3 border-0 border-t border-solid border-[var(--nexui-line)] pt-4" aria-label={texts.guestTitle} data-testid="share-guest">
                <h3 className="m-0 text-sm leading-5 font-semibold text-[var(--nexui-text)]">{texts.guestTitle}</h3>
                <p className="m-0 text-sm leading-5 text-[var(--nexui-text-muted)]" data-testid="share-guest-text">
                  {guestText ?? fillShare(texts.guestText, { name: sharing.thing.name })}
                </p>
                {!sharing.guest.allowed ? (
                  <Notice tone="warn" testId="share-guest-off">
                    {texts.guestOff}
                  </Notice>
                ) : !sharing.guest.link ? (
                  <Buttons>
                    <Button kind="secondary" icon="Link" disabled={busy} onClick={() => void act(() => api.setLink(kind, id, null))} testId="share-guest-make">
                      {texts.guestMake}
                    </Button>
                  </Buttons>
                ) : (
                  <>
                    {sharing.guest.link.url ? (
                      <div className="flex flex-col gap-1">
                        <p className="m-0 text-xs leading-4 text-[var(--nexui-text-muted)]">{texts.guestAddress}</p>
                        <CopyRow label={texts.guestAddress} value={sharing.guest.link.url} testId="share-guest-url" />
                      </div>
                    ) : (
                      <Notice tone="warn" testId="share-guest-unreadable">
                        {texts.guestUnreadable}
                      </Notice>
                    )}
                    {sharing.guest.link.feed && (
                      <div className="flex flex-col gap-1">
                        <p className="m-0 text-xs leading-4 text-[var(--nexui-text-muted)]">{texts.guestFeed}</p>
                        <CopyRow label={texts.guestFeed} value={sharing.guest.link.feed} testId="share-guest-feed" />
                      </div>
                    )}
                    {!sharing.guest.link.holds && <Badge tone="warn">{texts.guestRunOut}</Badge>}
                    <Segment
                      label={texts.guestValid}
                      options={[
                        { value: 'revoked', label: texts.guestUntilRevoked, testId: 'share-guest-forever' },
                        { value: 'day', label: texts.guestUntilDay, testId: 'share-guest-day' },
                      ]}
                      value={untilDay ? 'day' : 'revoked'}
                      onChange={(value) => {
                        setUntilDay(value === 'day')
                        if (value === 'revoked' && sharing.guest.link?.expires_on) void act(() => api.setLink(kind, id, null))
                      }}
                      disabled={busy}
                      testId="share-guest-valid"
                    />
                    {untilDay && (
                      <Field
                        label={texts.guestLastDay}
                        type="date"
                        min={today()}
                        defaultValue={sharing.guest.link.expires_on ?? ''}
                        key={sharing.guest.link.expires_on ?? 'none'}
                        onBlur={(event) => {
                          const value = event.target.value
                          if (value && value !== sharing.guest.link?.expires_on) void act(() => api.setLink(kind, id, value))
                        }}
                        data-testid="share-guest-last-day"
                      />
                    )}
                    <Buttons>
                      {!sharing.guest.link.readable && (
                        <Button kind="secondary" icon="RefreshCw" disabled={busy} onClick={() => void act(() => api.renewLink(kind, id))} testId="share-guest-renew">
                          {texts.guestRenew}
                        </Button>
                      )}
                      <Button kind="danger" icon="Unlink" disabled={busy} onClick={() => setRevoking(true)} testId="share-guest-revoke">
                        {texts.guestRevoke}
                      </Button>
                    </Buttons>
                  </>
                )}
              </section>
            )}
          </>
        )}
        <Buttons end>
          <Button kind="primary" icon="Check" onClick={onClose} testId="share-done">
            {texts.done}
          </Button>
        </Buttons>
      </div>
      {revoking && (
        <ConfirmDialog
          title={texts.guestRevokeAsk}
          text={texts.guestRevokeText}
          confirm={{ label: texts.guestRevoke, kind: 'danger', icon: 'Unlink' }}
          cancel={texts.cancel}
          closeLabel={kit.close}
          busy={busy}
          onCancel={() => setRevoking(false)}
          onConfirm={() => {
            setRevoking(false)
            void act(() => api.revokeLink(kind, id))
          }}
          testId="share-guest-revoke-ask"
        />
      )}
      {leaving && sharing && (
        <ConfirmDialog
          title={fillShare(texts.leaveAsk, { name: sharing.thing.name })}
          text={others.length === 0 ? texts.leaveTextAlone : texts.leaveText}
          confirm={{ label: texts.leave, kind: 'danger', icon: 'LogOut' }}
          cancel={texts.cancel}
          closeLabel={kit.close}
          busy={busy}
          onCancel={() => setLeaving(false)}
          onConfirm={() => void leave(sharing.me.id)}
          testId="share-leave-ask"
        />
      )}
    </Dialog>
  )
}
