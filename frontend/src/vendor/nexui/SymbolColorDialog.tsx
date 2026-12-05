/**
 * Since 1.6.0: the dialog "Symbol und Farbe" of a thing (nexnotes' folders, nextasks' lists and spaces), built like
 * `ConfirmDialog`: on top the thing as it will look (its symbol in its colour, its name beside it), then the colour
 * and the symbol, the problem in red, and below on the right "Abbrechen" (secondary, X) and "Speichern" (primary,
 * Check). Nothing is stored before "Speichern": the app gets the choice in `onSave` and closes the dialog itself (as
 * after a `ConfirmDialog`); `busy` and `error` are the app's while it stores. Enter in the search or the hex field
 * takes a symbol or a colour, never the dialog.
 */
import { useState, type ReactNode } from 'react'

import { Button } from './Button'
import { ColorField, type ColorChoice } from './ColorField'
import { hexOf } from './colors'
import { Dialog } from './Dialog'
import { SymbolMark, SymbolPicker } from './SymbolPicker'
import { MUTED, PLAIN } from './styles'
import { DEFAULT_SYMBOL } from './symbols'
import { useNexuiTexts } from './texts'

/** What a thing carries: its symbol (a lucide name) and its colour (`#rrggbb`, a fixed colour's value, or `''`). */
export type SymbolColor = { symbol: string; color: string }

export function SymbolColorDialog({
  value,
  onSave,
  onClose,
  colors = [],
  none = false,
  noSymbol = false,
  recentKey,
  title,
  name,
  fallback = DEFAULT_SYMBOL,
  busy = false,
  error,
  testId,
}: {
  /** What the thing carries now. */
  value: SymbolColor
  /** "Speichern": the choice; the app stores it and closes the dialog. */
  onSave: (value: SymbolColor) => void
  /** "Abbrechen", the close button, Escape and a click beside it. */
  onClose: () => void
  /** The app's fixed colours (see `ColorField`). */
  colors?: readonly ColorChoice[]
  /** True: "No colour" is a choice. */
  none?: boolean
  /** Since 1.7.0, true: "Ohne Symbol" is a choice (`SymbolPicker none`); the look on top shows `fallback` for it. */
  noSymbol?: boolean
  /** Where this browser keeps the own colours used last (see `ColorField`). */
  recentKey?: string | null
  /** The dialog's title ("Symbol und Farbe" by default). */
  title?: string
  /** The thing's name, beside its look on top. */
  name?: ReactNode
  /** What stands in for no symbol in the look on top (see `SymbolMark`). */
  fallback?: string
  busy?: boolean
  error?: ReactNode
  testId?: string
}) {
  const texts = useNexuiTexts()
  const [chosen, setChosen] = useState<SymbolColor>(value)
  // The look on top: an own colour as it is, a fixed one by its fill; none in the colour of the text.
  const fixed = colors.find((choice) => choice.value === chosen.color)
  const paint = fixed ? hexOf(fixed.fill ?? fixed.value) : chosen.color.trim().startsWith('#') ? hexOf(chosen.color) : null
  return (
    <Dialog title={title ?? texts.symbolColorTitle} onClose={onClose} closeLabel={texts.close} wide testId={testId}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) onSave(chosen)
        }}
      >
        <div data-part="symbol-color-look" data-testid="look-preview" className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px] border border-solid border-[var(--nexui-line)]">
            <SymbolMark name={chosen.symbol} color={paint} size={20} fallback={fallback} />
          </span>
          {name && <span className={`${PLAIN} min-w-0 truncate text-sm leading-5 ${MUTED}`}>{name}</span>}
        </div>
        <ColorField
          value={chosen.color}
          onChange={(color) => setChosen((now) => ({ ...now, color }))}
          colors={colors}
          none={none}
          recentKey={recentKey}
        />
        <SymbolPicker value={chosen.symbol} onChange={(symbol) => setChosen((now) => ({ ...now, symbol }))} color={paint} none={noSymbol} />
        {error && (
          <p role="alert" className={`${PLAIN} text-sm leading-5 text-[var(--nexui-danger)]`}>
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button kind="secondary" icon="X" onClick={onClose}>
            {texts.cancel}
          </Button>
          <Button type="submit" kind="primary" icon="Check" busy={busy}>
            {texts.save}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
