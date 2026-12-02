/**
 * The one search field of the nex apps (since 1.5.0, nexmail issue #26; the pattern is nexmail's own `Suchfeld`): a
 * magnifier in front, the words, and as soon as there are words an X at the end that empties the field. A click on the
 * X empties it, the app's results go back to what they were (the app hears `onValue('')`), and the focus stays in the
 * field, so that the next search can start at once. Escape does the same while there are words, in every browser (the
 * browsers' own cross is hidden: Chromium alone had one, and not everywhere). An empty field lets Escape pass to what
 * is behind it (a dialog, the page). The X is there in every width, on a phone too.
 *
 * The X is one of the few buttons of the kit without words, like the close button of a dialog: round, quiet, named
 * "Clear search" for readers and as its tooltip.
 *
 * `shortcut`: Ctrl+K (on a Mac ⌘K) jumps into the field and selects its words, shown at the end while it is empty
 * (only from 768 px on, where there is a keyboard); one field per view sets it. Other letters with `shortcut={['k',
 * 'f']}` (nexmail). Over an open dialog the keyboard is the dialog's.
 *
 * Two sizes like the buttons: `md` (40 px, as high as a `Field`) and `sm` (32 px, rows and narrow heads). The app sets
 * no class: the field takes the width it is given.
 */
import { Search, X } from 'lucide-react'
import { useEffect, useImperativeHandle, useRef } from 'react'
import type { InputHTMLAttributes, KeyboardEvent as ReactKeyboardEvent, ReactNode, Ref } from 'react'

import { isSearchShortcut } from './searchKeys'
import { MUTED } from './styles'
import { fill, useNexuiTexts } from './texts'

export type SearchFieldProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'defaultValue' | 'onChange' | 'type' | 'className' | 'style' | 'size' | 'aria-label'
> & {
  /** The words in the field; the app holds them (and waits a moment before it searches, where it wants that). */
  value: string
  /** Every change, `''` when the X or Escape empties the field. */
  onValue: (value: string) => void
  /** The field's name for readers (and its placeholder, unless `placeholder` says otherwise). */
  label: string
  size?: 'md' | 'sm'
  /** Ctrl/⌘+K jumps into the field (true), or these letters; one field per view. */
  shortcut?: boolean | readonly string[]
  /** What belongs to the search and stands inside the field at its end (where to search, a count). */
  end?: ReactNode
  /** The input itself, for an app that moves the focus there. */
  inputRef?: Ref<HTMLInputElement | null>
  testId?: string
}

function onMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(`${navigator.platform} ${navigator.userAgent}`)
}

const SIZE = {
  md: { box: 'h-10 gap-2 px-3', input: 'text-sm leading-5', icon: 'h-4 w-4', clear: 'h-6 w-6', cross: 'h-3.5 w-3.5' },
  sm: { box: 'h-8 gap-1.5 px-2.5', input: 'text-[13px] leading-[18px]', icon: 'h-3.5 w-3.5', clear: 'h-5 w-5', cross: 'h-3 w-3' },
} as const

export function SearchField({
  value,
  onValue,
  label,
  size = 'md',
  shortcut = false,
  end,
  inputRef,
  testId,
  placeholder,
  onKeyDown,
  disabled,
  ...rest
}: SearchFieldProps) {
  const texts = useNexuiTexts()
  const field = useRef<HTMLInputElement | null>(null)
  useImperativeHandle<HTMLInputElement | null, HTMLInputElement | null>(inputRef, () => field.current, [])
  const keys = shortcut === true ? ['k'] : shortcut === false ? [] : shortcut
  const keyList = keys.join(',')
  const words = value.length > 0
  const look = SIZE[size]

  useEffect(() => {
    if (!keyList) return
    const letters = keyList.split(',')
    function jump(event: KeyboardEvent) {
      if (!isSearchShortcut(event, letters) || !field.current || field.current.disabled) return
      const dialog = document.querySelector('[aria-modal="true"]')
      if (dialog && !dialog.contains(field.current)) return
      event.preventDefault()
      field.current.focus()
      field.current.select()
    }
    document.addEventListener('keydown', jump)
    return () => document.removeEventListener('keydown', jump)
  }, [keyList])

  function clear() {
    onValue('')
    field.current?.focus()
  }

  function key(event: ReactKeyboardEvent<HTMLInputElement>) {
    onKeyDown?.(event)
    if (event.defaultPrevented || event.key !== 'Escape' || !words) return
    // Escape belongs to the search here, not to the dialog or page behind it.
    event.preventDefault()
    event.stopPropagation()
    clear()
  }

  const hint = keys.length > 0 ? fill(texts.searchShortcut, { key: onMac() ? '⌘' : texts.searchCtrl, letter: (keys[0] ?? 'k').toUpperCase() }) : ''

  return (
    <div
      data-part="search-field"
      data-size={size}
      className={`flex w-full min-w-0 items-center rounded-[9px] border border-solid border-[var(--nexui-edge)] bg-[var(--nexui-field)] text-[var(--nexui-text)] tracking-normal transition-[border-color,box-shadow] focus-within:border-[var(--nexui-accent)] focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--nexui-accent)_28%,transparent)] ${disabled ? 'opacity-60' : ''} ${look.box}`}
    >
      <Search aria-hidden className={`${look.icon} shrink-0 ${MUTED}`} />
      <input
        {...rest}
        ref={field}
        type="search"
        value={value}
        disabled={disabled}
        onChange={(event) => onValue(event.target.value)}
        onKeyDown={key}
        placeholder={placeholder ?? label}
        aria-label={label}
        data-testid={testId}
        className={`m-0 block h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[var(--nexui-text)] [font-family:inherit] outline-none placeholder:text-[var(--nexui-text-muted)] disabled:cursor-not-allowed [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden ${look.input}`}
      />
      {words && !disabled && (
        <button
          type="button"
          data-part="search-clear"
          aria-label={texts.searchClear}
          title={texts.searchClear}
          // Keep the focus in the field: without this the click moves it to the button for a moment.
          onMouseDown={(event) => event.preventDefault()}
          onClick={clear}
          className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 ${MUTED} hover:bg-[var(--nexui-surface-hover)] hover:text-[var(--nexui-text)] focus-visible:outline-2 focus-visible:outline-[var(--nexui-accent)] ${look.clear}`}
        >
          <X aria-hidden className={look.cross} />
        </button>
      )}
      {hint && !words && (
        <kbd
          aria-hidden
          data-part="search-shortcut"
          className={`hidden shrink-0 rounded-[5px] border border-solid border-[var(--nexui-line)] px-1.5 font-mono text-[11px] leading-[18px] md:inline ${MUTED}`}
        >
          {hint}
        </kbd>
      )}
      {end}
    </div>
  )
}
