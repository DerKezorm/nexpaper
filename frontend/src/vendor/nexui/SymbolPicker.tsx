/**
 * Since 1.6.0: the symbol of a thing (a folder, a list, a calendar …), the same in every nex app (nexnotes'
 * `SymbolPicker`, which nextasks, nextime and nexfolk copied).
 *
 * `SymbolPicker`: a search over the names in the page's language, in German and in English and over the search words
 * of both, otherwise all 272 symbols in their 18 groups. One stop in the tab order: the arrow keys move inside the
 * grid (up and down by a row, the nearest symbol by position, as the groups' rows differ in length), Home and End go to
 * the first and the last; Enter or Space on a symbol takes it, Enter in the search takes the only match (and never
 * sends the form around it). The chosen one stays marked, also when the search hides it; with a colour it shows in it.
 * Since 1.7.0 `none` puts "Ohne Symbol" (value `''`, drawn as Ban) first, above the groups, for an app whose things
 * may go back to a mark it works out itself (nexlore's spaces and folders); a search leaves it out.
 *
 * `SymbolMark`: a stored symbol drawn in a colour. A name the catalogue does not know is never drawn as given: the
 * fallback stands in (`list` unless the app names another, nexnotes' folders `folder`). A colour that is neither
 * `#rrggbb` nor `var(--…)` is left out: the mark takes the colour of the text around it.
 */
import { Ban } from 'lucide-react'
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { symbolColor } from './colors'
import { SearchField } from './SearchField'
import { FOCUS, LABEL, MUTED, PLAIN } from './styles'
import { DEFAULT_SYMBOL, SYMBOL_GROUPS, findSymbols, symbolOf, type SymbolEntry } from './symbols'
import { NEXUI_TEXTS, useNexuiTexts } from './texts'

export function SymbolMark({
  name,
  color,
  size = 16,
  fallback = DEFAULT_SYMBOL,
  label,
  className,
  testId,
}: {
  /** The stored symbol (a lucide name of the catalogue). */
  name: string | null | undefined
  /** `#rrggbb` or `var(--…)`; without it the colour of the text around it. */
  color?: string | null
  size?: number
  /** What stands in for an empty or unknown name (a name of the catalogue; `list` by default). */
  fallback?: string
  /** Only when no words stand beside it: then it is an image with this name, else hidden from readers. */
  label?: string
  className?: string
  testId?: string
}) {
  const { Icon, name: shown } = symbolOf(name, fallback)
  const paint = symbolColor(color)
  return (
    <Icon
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
      data-symbol={shown}
      data-color={paint}
      data-testid={testId}
      width={size}
      height={size}
      strokeWidth={2}
      className={`shrink-0 ${className ?? ''}`}
      style={paint ? { color: paint } : undefined}
    />
  )
}

const CELLS = 'grid grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1.5'

export function SymbolPicker({
  value,
  onChange,
  color,
  label,
  hideLabel = false,
  none = false,
  testId,
}: {
  /** The chosen symbol (a lucide name), `''` for none. */
  value: string
  onChange: (name: string) => void
  /** The thing's colour (`#rrggbb` or `var(--…)`): the chosen symbol shows in it. */
  color?: string | null
  /** The name of the choice, written above it like the label of a field ("Symbol" by default). */
  label?: string
  /** Only for readers (a dialog that names the choice itself). */
  hideLabel?: boolean
  /** Since 1.7.0: "Ohne Symbol" (`''`) is a choice, first above the groups. */
  none?: boolean
  testId?: string
}) {
  const texts = useNexuiTexts()
  const [query, setQuery] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  const names = texts.symbols.names
  const title = (entry: SymbolEntry) => names[entry.name] ?? entry.name
  const found = useMemo(
    () =>
      findSymbols(query, (entry) =>
        [names[entry.name], NEXUI_TEXTS.de.symbols.names[entry.name], NEXUI_TEXTS.en.symbols.names[entry.name]].filter(Boolean).join(' '),
      ),
    [query, names],
  )
  const searching = query.trim() !== ''
  const withNone = none && !searching
  // The one stop in the tab order: the chosen symbol if it shows ("Ohne Symbol" for ''), else the first.
  const stop = found.some((entry) => entry.name === value) ? value : withNone ? '' : found[0]?.name
  const paint = symbolColor(color)
  const name = label ?? texts.symbolLabel

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...(grid.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    const here = buttons[at]!.getBoundingClientRect()
    // Up and down: the nearest symbol in the row above or below, by position (the groups' rows differ in length).
    const vertical = (down: boolean) => {
      const rows = buttons.filter((button) => {
        const box = button.getBoundingClientRect()
        return down ? box.top > here.top + 1 : box.top < here.top - 1
      })
      if (rows.length === 0) return at
      const tops = rows.map((button) => button.getBoundingClientRect().top)
      const row = down ? Math.min(...tops) : Math.max(...tops)
      const inRow = rows.filter((button) => Math.abs(button.getBoundingClientRect().top - row) < 1)
      const best = inRow.reduce((a, b) =>
        Math.abs(b.getBoundingClientRect().left - here.left) < Math.abs(a.getBoundingClientRect().left - here.left) ? b : a,
      )
      return buttons.indexOf(best)
    }
    const next =
      event.key === 'ArrowRight' ? Math.min(at + 1, buttons.length - 1)
      : event.key === 'ArrowLeft' ? Math.max(at - 1, 0)
      : event.key === 'ArrowDown' ? vertical(true)
      : event.key === 'ArrowUp' ? vertical(false)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? buttons.length - 1
      : -1
    if (next < 0) return
    event.preventDefault()
    buttons[next]?.focus()
  }

  const button = (entry: SymbolEntry) => {
    const chosen = entry.name === value
    return (
      <button
        key={entry.name}
        type="button"
        role="radio"
        aria-checked={chosen}
        aria-label={title(entry)}
        title={title(entry)}
        tabIndex={entry.name === stop ? 0 : -1}
        onClick={() => onChange(entry.name)}
        data-symbol={entry.name}
        className={
          `grid h-9 w-full min-w-0 cursor-pointer place-items-center rounded-[9px] border-0 p-0 transition-colors ${FOCUS} ` +
          (chosen
            ? 'bg-[color-mix(in_srgb,var(--nexui-accent)_14%,transparent)] text-[var(--nexui-accent-text)] ring-2 ring-[var(--nexui-accent)]'
            : `bg-transparent ${MUTED} hover:bg-[var(--nexui-surface-hover)] hover:text-[var(--nexui-text)]`)
        }
        style={chosen && paint ? { color: paint } : undefined}
      >
        <entry.icon aria-hidden className="h-[18px] w-[18px]" strokeWidth={2} />
      </button>
    )
  }

  const noneButton = () => {
    const chosen = value === ''
    return (
      <button
        type="button"
        role="radio"
        aria-checked={chosen}
        aria-label={texts.symbolWithout}
        title={texts.symbolWithout}
        tabIndex={stop === '' ? 0 : -1}
        onClick={() => onChange('')}
        data-symbol=""
        data-testid="symbol-none"
        className={
          `grid h-9 w-full min-w-0 cursor-pointer place-items-center rounded-[9px] border-0 p-0 transition-colors ${FOCUS} ` +
          (chosen
            ? 'bg-[color-mix(in_srgb,var(--nexui-accent)_14%,transparent)] text-[var(--nexui-accent-text)] ring-2 ring-[var(--nexui-accent)]'
            : `bg-transparent ${MUTED} hover:bg-[var(--nexui-surface-hover)] hover:text-[var(--nexui-text)]`)
        }
      >
        <Ban aria-hidden className="h-[18px] w-[18px]" strokeWidth={2} />
      </button>
    )
  }

  return (
    <fieldset data-part="symbol-picker" data-testid={testId} className="m-0 min-w-0 border-0 p-0">
      <legend className={hideLabel ? 'sr-only' : `${LABEL} mb-1 p-0`}>{name}</legend>
      <div className="mb-2">
        <SearchField
          value={query}
          onValue={setQuery}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              // Enter takes the only match instead of sending the form.
              event.preventDefault()
              if (found.length === 1) onChange(found[0]!.name)
            }
          }}
          label={texts.symbolSearch}
          testId="symbol-search"
        />
      </div>
      <div
        ref={grid}
        role="radiogroup"
        aria-label={name}
        onKeyDown={move}
        data-testid="symbol-grid"
        className="h-60 overflow-y-auto rounded-[9px] p-1.5"
      >
        {searching ? (
          found.length > 0 ? (
            <div className={CELLS}>{found.map(button)}</div>
          ) : (
            <p className={`${PLAIN} py-3 text-sm leading-5 ${MUTED}`}>{texts.symbolNone}</p>
          )
        ) : (
          <>
            {withNone && <div className={`${CELLS} mb-3`}>{noneButton()}</div>}
            {SYMBOL_GROUPS.map((group) => (
              <div key={group} className="mb-3 last:mb-0" data-group={group}>
                <p className={`${PLAIN} mb-1.5 text-[11px] leading-4 font-semibold tracking-wider uppercase ${MUTED}`}>{texts.symbols.groups[group]}</p>
                <div className={CELLS}>{found.filter((entry) => entry.group === group).map(button)}</div>
              </div>
            ))}
          </>
        )}
      </div>
    </fieldset>
  )
}
