/**
 * Since 1.6.0: the colour of a thing, the same in every nex app (nexnotes' and nextasks' `ColorField`): the app's fixed
 * colours, the own colours used last on this device, and any other through the system's colour picker or typed as
 * `#rrggbb`. An own colour is stored as `#rrggbb` (lower case); a fixed one as the `value` the app gives it (its key,
 * `honey`, or a `#rrggbb` of its own). `none` adds "No colour" (value `''`) as the first choice.
 *
 * The swatches are one choice (`radiogroup`) with one stop in the tab order: the arrow keys move (up and down by a row
 * of six), Home and End go to the first and the last, Enter or Space takes one. The chosen one carries a check mark in
 * black or white, whichever reads on it; the ring of the keyboard focus is an outline of its own, so focus never looks
 * like a choice. The kit draws only the colours the app hands it (`fill`, `#rrggbb`); something else is left out.
 */
import { Ban, Check } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

import { PICKER_START, RECENT_COLORS, RECENT_COLORS_KEY, hexOf, inkOn, rememberColor, useRecentColors } from './colors'
import { FIELD, FOCUS, LABEL, MUTED, PLAIN } from './styles'
import { fill, useNexuiTexts } from './texts'

/** A fixed colour of the app: what is stored (`value`), its name, and how it looks (`fill`, `#rrggbb`; without it the
 * value, when that is a `#rrggbb`). */
export type ColorChoice = { value: string; label: string; fill?: string }

/** How many swatches stand in a row (the arrow keys up and down move by it). */
const ROW = 6

/** The hex field: a field of the kit, narrow and in fixed letters. */
const HEX_FIELD = `${FIELD.replace('w-full', 'w-28')} font-mono`

function Swatch({
  fill: paint,
  label,
  chosen,
  stop,
  onChoose,
  value,
}: {
  fill: string | null
  label: string
  chosen: boolean
  stop: boolean
  onChoose: () => void
  value: string
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      aria-label={label}
      title={label}
      tabIndex={stop ? 0 : -1}
      onClick={onChoose}
      data-color={value}
      className={
        `flex h-8 min-w-0 cursor-pointer items-center justify-center rounded-[9px] p-0 ${FOCUS} ` +
        (chosen
          ? 'border-0 ring-2 ring-[var(--nexui-text)] ring-offset-2 ring-offset-[var(--nexui-surface)]'
          : 'border border-solid border-[var(--nexui-edge)]') +
        (paint ? '' : ` bg-transparent ${MUTED}`)
      }
      style={paint ? { background: paint } : undefined}
    >
      {paint ? (
        chosen && <Check aria-hidden className="h-4 w-4" strokeWidth={3} style={{ color: inkOn(paint) }} data-testid="color-chosen" />
      ) : (
        <Ban aria-hidden className="h-4 w-4" strokeWidth={2} />
      )}
    </button>
  )
}

export function ColorField({
  value,
  onChange,
  colors = [],
  none = false,
  recentKey = RECENT_COLORS_KEY,
  label,
  hideLabel = false,
  testId,
}: {
  /** The chosen colour: a fixed one's `value`, an own `#rrggbb`, or `''` for none. */
  value: string
  onChange: (color: string) => void
  /** The app's fixed colours, in their order (the kit has none of its own). */
  colors?: readonly ColorChoice[]
  /** True: "No colour" is the first choice (value `''`). */
  none?: boolean
  /** Where this browser keeps the own colours used last (`localStorage`); null keeps none. The app may name its own
   * place, e.g. per account. */
  recentKey?: string | null
  /** The name of the choice, written above it like the label of a field ("Farbe" by default). */
  label?: string
  /** Only for readers (a dialog that names the choice itself). */
  hideLabel?: boolean
  testId?: string
}) {
  const texts = useNexuiTexts()
  const own = useId()
  const recent = useRecentColors(recentKey)
  const fixed = colors
    .map((choice) => ({ ...choice, shown: hexOf(choice.fill ?? choice.value) }))
    .filter((choice): choice is ColorChoice & { shown: string } => choice.shown !== null)
  const fixedValues = new Set(fixed.map((choice) => choice.value))
  // An own colour is a #rrggbb that is not the value of a fixed one.
  const ownValue = value.trim().startsWith('#') && !fixedValues.has(value) ? hexOf(value) : null
  const owns = [...(ownValue ? [ownValue] : []), ...recent]
    .filter((hex, index, list) => list.indexOf(hex) === index && !fixedValues.has(hex))
    .slice(0, RECENT_COLORS)
  const [draft, setDraft] = useState(ownValue ?? '')
  const [wrong, setWrong] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const swatches = useRef<HTMLDivElement>(null)
  const name = label ?? texts.colorLabel
  const errorId = `${own}-hex-wrong`

  // A new own colour from outside (the picker, a swatch, the app) shows in the field (React's "adjusting state when a
  // prop changes", without an effect).
  const [draftOf, setDraftOf] = useState(ownValue)
  if (draftOf !== ownValue) {
    setDraftOf(ownValue)
    setDraft(ownValue ?? '')
  }

  /** An own colour is chosen: it goes first in the row of recent ones. */
  const takeOwn = (hex: string) => {
    setWrong(false)
    if (recentKey) rememberColor(recentKey, hex)
    onChange(hex)
  }
  const take = useRef(takeOwn)
  useEffect(() => {
    take.current = takeOwn
  })

  // The system's picker reports every move while it is open ("input") and the result when it closes ("change"): the
  // field follows the moves, the choice is the result.
  useEffect(() => {
    const input = picker.current
    if (!input) return
    const done = () => {
      const hex = hexOf(input.value)
      if (hex) take.current(hex)
    }
    input.addEventListener('change', done)
    return () => input.removeEventListener('change', done)
  }, [])

  const typed = () => {
    if (!draft.trim()) return
    const hex = hexOf(draft)
    if (hex) {
      if (hex !== ownValue) takeOwn(hex)
    } else setWrong(true)
  }

  type Entry = { key: string; value: string; fill: string | null; label: string; own: boolean }
  const entries: Entry[] = [
    ...(none ? [{ key: 'none', value: '', fill: null, label: texts.colorNone, own: false }] : []),
    ...fixed.map((choice) => ({ key: `fixed-${choice.value}`, value: choice.value, fill: choice.shown, label: choice.label, own: false })),
    ...owns.map((hex) => ({ key: `own-${hex}`, value: hex, fill: hex, label: fill(texts.colorOwn, { hex }), own: true })),
  ]
  const chosenAt = entries.findIndex((entry) => (entry.own ? entry.value === ownValue : entry.value === value))
  const stopAt = chosenAt >= 0 ? chosenAt : 0

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...(swatches.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    const last = buttons.length - 1
    const next =
      event.key === 'ArrowRight' ? Math.min(at + 1, last)
      : event.key === 'ArrowLeft' ? Math.max(at - 1, 0)
      : event.key === 'ArrowDown' ? (at + ROW <= last ? at + ROW : at)
      : event.key === 'ArrowUp' ? (at - ROW >= 0 ? at - ROW : at)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? last
      : -1
    if (next < 0) return
    event.preventDefault()
    buttons[next]?.focus()
  }

  return (
    <fieldset data-part="color-field" data-testid={testId} className="m-0 min-w-0 border-0 p-0">
      <legend className={hideLabel ? 'sr-only' : `${LABEL} mb-1 p-0`}>{name}</legend>
      {entries.length > 0 && (
        <div ref={swatches} role="radiogroup" aria-label={name} onKeyDown={move} className="grid grid-cols-6 gap-2 p-0.5">
          {entries.map((entry, index) => (
            <Swatch
              key={entry.key}
              value={entry.value}
              fill={entry.fill}
              label={entry.label}
              chosen={index === chosenAt}
              stop={index === stopAt}
              onChoose={() => (entry.own ? takeOwn(entry.value) : onChange(entry.value))}
            />
          ))}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className={`${PLAIN} flex items-center gap-2 text-sm leading-5 text-[var(--nexui-text)]`}>
          <input
            ref={picker}
            type="color"
            value={ownValue ?? fixed.find((choice) => choice.value === value)?.shown ?? fixed[0]?.shown ?? PICKER_START}
            aria-label={texts.colorPick}
            onChange={(event) => {
              setDraft(event.target.value)
              setWrong(false)
            }}
            className="h-8 w-10 cursor-pointer rounded-[9px] border border-solid border-[var(--nexui-edge)] bg-transparent p-0.5"
            data-testid="color-picker"
          />
          {texts.colorCustom}
        </label>
        <input
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
            setWrong(false)
          }}
          onBlur={typed}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            // Enter takes the colour instead of sending the form.
            event.preventDefault()
            typed()
          }}
          placeholder="#rrggbb"
          aria-label={texts.colorHex}
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? errorId : undefined}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          className={HEX_FIELD}
          data-testid="color-hex"
        />
      </div>
      {wrong && (
        <p id={errorId} role="alert" className={`${PLAIN} mt-1 text-xs leading-4 text-[var(--nexui-danger)]`}>
          {texts.colorHexWrong}
        </p>
      )}
    </fieldset>
  )
}
