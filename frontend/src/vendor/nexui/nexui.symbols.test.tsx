// @vitest-environment jsdom
/**
 * Since 1.6.0, the kit's own test of the symbol and the colour of a thing, run in every app's vitest (it comes with the
 * kit, unchanged): the catalogue (the union of nexnotes and nextasks, stored by lucide names, the apps' earlier names
 * mapped), the search in German and English, `SymbolMark` with unknown names and colours, `SymbolPicker` (one tab stop,
 * arrows, Enter takes the only match, the chosen one stays marked), `ColorField` (fixed, own, recent, `#rrggbb`) and
 * `SymbolColorDialog` (nothing stored before "Speichern").
 */
import { fireEvent, getAllByRole, getByRole, queryByRole } from '@testing-library/dom'
import { act, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ColorField,
  NEXUI_TEXTS,
  NexuiLanguage,
  RECENT_COLORS,
  SYMBOL_GROUPS,
  SYMBOLS,
  SymbolColorDialog,
  SymbolMark,
  SymbolPicker,
  findSymbols,
  forgetRecentColors,
  hexOf,
  inkOn,
  isSymbol,
  readRecentColors,
  readableColor,
  symbolColor,
  symbolFromAppName,
  symbolOrDefault,
} from './index'
import type { ColorChoice, SymbolColor } from './index'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let shown: { root: HTMLElement; unmount: () => void } | null = null

function show(element: ReactNode): HTMLElement {
  const root = document.createElement('div')
  document.body.append(root)
  const react = createRoot(root)
  act(() => react.render(element))
  shown = {
    root,
    unmount: () => {
      act(() => react.unmount())
      root.remove()
    },
  }
  return root
}

afterEach(() => {
  shown?.unmount()
  shown = null
  try {
    localStorage.clear()
  } catch {
    // no storage in this run
  }
  forgetRecentColors()
})

const COLORS: ColorChoice[] = [
  { value: 'honey', label: 'Honig', fill: '#f2c14e' },
  { value: 'blue', label: 'Blau', fill: '#60a5fa' },
  { value: '#22a08a', label: 'Türkis' },
  { value: 'broken', label: 'Kaputt', fill: 'url(x)' },
]

describe('the catalogue of symbols (since 1.6.0)', () => {
  it('holds 272 symbols in 18 groups, each by its lucide name, none twice, every group used', () => {
    expect(SYMBOLS).toHaveLength(272)
    expect(SYMBOL_GROUPS).toHaveLength(18)
    const names = SYMBOLS.map((entry) => entry.name)
    expect(new Set(names).size).toBe(272)
    for (const name of names) expect(name).toMatch(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
    for (const group of SYMBOL_GROUPS) expect(SYMBOLS.some((entry) => entry.group === group), group).toBe(true)
    expect(names.slice(0, 3)).toEqual(['list', 'list-checks', 'circle-check'])
    // What nextasks lacked: the chef's hat of nexnotes.
    expect(isSymbol('chef-hat')).toBe(true)
  })

  it("holds since 1.7.0 the twelve lucide symbols nexlore's spaces and folders carried (scan-box as scan), each in its group", () => {
    const added = {
      'archive-x': 'general', key: 'general', apple: 'food', 'layout-dashboard': 'work', 'notepad-text': 'work',
      'book-dashed': 'learning', 'test-tube-diagonal': 'learning', play: 'leisure', 'code-xml': 'tech',
      'database-backup': 'tech', network: 'tech', scan: 'tech',
    }
    expect(Object.fromEntries(SYMBOLS.filter((entry) => entry.name in added).map((entry) => [entry.name, entry.group]))).toEqual(added)
    // The classic key is its own symbol now; nexnotes' earlier `key` still means the round one.
    expect([NEXUI_TEXTS.de.symbols.names.key, NEXUI_TEXTS.de.symbols.names['key-round']]).toEqual(['Schlüssel, klassisch', 'Schlüssel'])
    expect(symbolFromAppName('key', 'nexnotes')).toBe('key-round')
  })

  it('names every symbol and group in German, English, French and Italian', () => {
    for (const language of ['de', 'en', 'fr', 'it'] as const) {
      const words = NEXUI_TEXTS[language].symbols
      expect(Object.keys(words.names).sort()).toEqual(SYMBOLS.map((entry) => entry.name).sort())
      for (const [name, text] of Object.entries(words.names)) expect(text.trim(), `${language}.${name}`).not.toBe('')
      expect(Object.keys(words.groups)).toEqual([...SYMBOL_GROUPS])
    }
    expect([NEXUI_TEXTS.de.symbols.names['list-checks'], NEXUI_TEXTS.en.symbols.names['book-open']]).toEqual(['Checkliste', 'Open book'])
  })

  it("maps the apps' earlier names onto lucide names, the open and the closed book apart", () => {
    expect(symbolFromAppName('book', 'nexnotes')).toBe('book-open')
    expect(symbolFromAppName('book-closed', 'nexnotes')).toBe('book')
    expect(symbolFromAppName('book', 'nextasks')).toBe('book')
    expect(symbolFromAppName('open', 'nextasks')).toBe('book-open')
    expect([symbolFromAppName('checklist', 'nextasks'), symbolFromAppName('checklist', 'nexnotes')]).toEqual(['list-checks', 'list-checks'])
    expect([symbolFromAppName('idea', 'nextasks'), symbolFromAppName('lightbulb', 'nexnotes')]).toEqual(['lightbulb', 'lightbulb'])
    expect([symbolFromAppName('phone', 'nexnotes'), symbolFromAppName('call', 'nextasks')]).toEqual(['smartphone', 'phone'])
    expect([symbolFromAppName('list', 'nexnotes'), symbolFromAppName('chef-hat', 'nexnotes')]).toEqual(['list', 'chef-hat'])
    expect(symbolFromAppName('nonsense', 'nextasks')).toBeNull()
    // Every earlier nexnotes name lands on its own symbol.
    for (const entry of SYMBOLS) if (entry.was) expect(symbolFromAppName(entry.was, 'nexnotes'), entry.was).toBe(entry.name)
  })

  it("maps nexlore's own names and its `l:` lucide names since 1.7.0, and nothing the catalogue does not hold", () => {
    expect(['home', 'idea', 'template', 'book', 'travel', 'health'].map((name) => symbolFromAppName(name, 'nexlore'))).toEqual([
      'house', 'lightbulb', 'file-text', 'book-open', 'plane', 'pill',
    ])
    expect(['l:server', 'l:code-xml', 'l:key', 'l:book', 'l:scan-box'].map((name) => symbolFromAppName(name, 'nexlore'))).toEqual([
      'server', 'code-xml', 'key', 'book', 'scan',
    ])
    expect(['l:no-such', 'house', 'l:', 'toString'].map((name) => symbolFromAppName(name, 'nexlore'))).toEqual([null, null, null, null])
    for (const name of ['archive', 'book', 'calendar', 'code', 'cooking', 'folder', 'globe', 'health', 'heart', 'home', 'idea', 'image', 'leaf', 'lock', 'money', 'music', 'school', 'server', 'star', 'template', 'tool', 'travel', 'users', 'work'])
      expect(isSymbol(symbolFromAppName(name, 'nexlore')), name).toBe(true)
  })

  it('finds by the start of a word, without accents, in the names given and the search words of both languages', () => {
    const names = (entry: (typeof SYMBOLS)[number]) => `${NEXUI_TEXTS.de.symbols.names[entry.name]} ${NEXUI_TEXTS.en.symbols.names[entry.name]}`
    expect(findSymbols('kuhl', names).map((entry) => entry.name)).toContain('refrigerator')
    expect(findSymbols('cafe', names).map((entry) => entry.name)).toContain('coffee')
    expect(findSymbols('hund', names).map((entry) => entry.name)).toEqual(['dog'])
    expect(findSymbols('shopping cart', names).map((entry) => entry.name)).toEqual(['shopping-cart'])
    expect(findSymbols('   ')).toBe(SYMBOLS)
    expect(findSymbols('zzzz')).toEqual([])
  })
})

describe('SymbolMark (since 1.6.0)', () => {
  it('draws a known symbol in its colour, hidden beside words', () => {
    const root = show(<SymbolMark name="dog" color="#AABBCC" size={20} testId="mark" />)
    const mark = root.querySelector<SVGElement>('[data-testid="mark"]')!
    expect([mark.dataset.symbol, mark.dataset.color, mark.getAttribute('aria-hidden'), mark.getAttribute('width')]).toEqual(['dog', '#aabbcc', 'true', '20'])
    expect(mark.style.color).not.toBe('')
  })

  it('never draws an unknown name as given: the fallback stands in, else list', () => {
    const root = show(
      <>
        <SymbolMark name={'<img src=x onerror=alert(1)>'} testId="a" />
        <SymbolMark name="nonsense" fallback="folder" testId="b" />
        <SymbolMark name={null} fallback="no-such-symbol" testId="c" />
      </>,
    )
    expect(['a', 'b', 'c'].map((id) => root.querySelector<SVGElement>(`[data-testid="${id}"]`)?.dataset.symbol)).toEqual(['list', 'folder', 'list'])
    expect(root.innerHTML).not.toContain('onerror')
    expect([symbolOrDefault('dog'), symbolOrDefault('', 'house')]).toEqual(['dog', 'house'])
  })

  it('takes only #rrggbb or a CSS variable as its colour, and is an image only when named', () => {
    expect([symbolColor('#1E3A8A'), symbolColor('var(--nexui-accent)'), symbolColor('red'), symbolColor('#fff'), symbolColor('red;background:url(x)')]).toEqual([
      '#1e3a8a',
      'var(--nexui-accent)',
      undefined,
      undefined,
      undefined,
    ])
    const root = show(<SymbolMark name="cat" color="url(evil)" label="Katze" />)
    const mark = getByRole(root, 'img', { name: 'Katze' })
    expect(mark.getAttribute('style') ?? '').toBe('')
  })
})

describe('SymbolPicker (since 1.6.0)', () => {
  function Holder({ start = 'dog', language = 'de', color }: { start?: string; language?: string; color?: string }) {
    const [value, setValue] = useState(start)
    return (
      <NexuiLanguage language={language}>
        <form onSubmit={() => sent()}>
          <SymbolPicker value={value} onChange={(name) => {
            picked(name)
            setValue(name)
          }} color={color} />
        </form>
      </NexuiLanguage>
    )
  }
  let picked = vi.fn()
  let sent = vi.fn()

  function open(props: Parameters<typeof Holder>[0] = {}) {
    picked = vi.fn()
    sent = vi.fn()
    const root = show(<Holder {...props} />)
    const group = getByRole(root, 'radiogroup', { name: 'Symbol' })
    const search = getByRole(root, 'searchbox', { name: 'Symbol suchen, etwa Einkauf oder Hund' })
    return { root, group, search }
  }

  function typeInto(field: HTMLElement, text: string) {
    act(() => {
      fireEvent.input(field, { target: { value: text } })
    })
  }

  it('shows every symbol in its group, named in the page language, with one stop in the tab order on the chosen one', () => {
    const { root, group } = open()
    const radios = getAllByRole(group, 'radio')
    expect(radios).toHaveLength(272)
    expect(radios.filter((radio) => radio.tabIndex === 0).map((radio) => radio.dataset.symbol)).toEqual(['dog'])
    expect(getByRole(group, 'radio', { name: 'Hund' }).getAttribute('aria-checked')).toBe('true')
    expect(root.querySelector('[data-group="food"] p')?.textContent).toBe('Essen und Trinken')
    expect(root.querySelector('legend')?.textContent).toBe('Symbol')
  })

  it('moves with the arrows, Home and End, and takes a symbol on click', () => {
    const { group } = open()
    const radios = getAllByRole(group, 'radio')
    const dog = radios.find((radio) => radio.dataset.symbol === 'dog')!
    act(() => dog.focus())
    fireEvent.keyDown(dog, { key: 'ArrowRight' })
    expect((document.activeElement as HTMLElement).dataset.symbol).toBe(radios[radios.indexOf(dog) + 1]!.dataset.symbol)
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(dog)
    fireEvent.keyDown(dog, { key: 'End' })
    expect((document.activeElement as HTMLElement).dataset.symbol).toBe('equal')
    fireEvent.keyDown(document.activeElement!, { key: 'Home' })
    expect((document.activeElement as HTMLElement).dataset.symbol).toBe('list')
    act(() => fireEvent.click(getByRole(group, 'radio', { name: 'Katze' })))
    expect(picked).toHaveBeenLastCalledWith('cat')
    expect(getByRole(group, 'radio', { name: 'Katze' }).getAttribute('aria-checked')).toBe('true')
  })

  it('finds German names from an English page, takes the only match on Enter without sending the form, and says when nothing is found', () => {
    picked = vi.fn()
    sent = vi.fn()
    const root = show(<Holder language="en" />)
    const search = getByRole(root, 'searchbox', { name: 'Search symbols, such as shopping or dog' })
    typeInto(search, 'kühlschrank')
    const group = getByRole(root, 'radiogroup', { name: 'Symbol' })
    expect(getAllByRole(group, 'radio').map((radio) => radio.getAttribute('aria-label'))).toEqual(['Fridge'])
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    act(() => {
      search.dispatchEvent(enter)
    })
    expect(enter.defaultPrevented).toBe(true)
    expect(picked).toHaveBeenLastCalledWith('refrigerator')
    expect(sent).not.toHaveBeenCalled()
    typeInto(search, 'qqqq')
    expect(root.textContent).toContain('No symbol found.')
  })

  it('keeps the chosen one marked after a search hid it, and shows it in the colour of the thing', () => {
    const { group, search } = open({ color: '#3a84d0' })
    typeInto(search, 'katze')
    expect(queryByRole(group, 'radio', { name: 'Hund' })).toBeNull()
    expect(getAllByRole(group, 'radio')[0]!.tabIndex).toBe(0)
    typeInto(search, '')
    const dog = getByRole(group, 'radio', { name: 'Hund' })
    expect([dog.getAttribute('aria-checked'), dog.tabIndex]).toEqual(['true', 0])
    expect(dog.style.color).not.toBe('')
    expect(getByRole(group, 'radio', { name: 'Katze' }).style.color).toBe('')
  })

  it('offers "Ohne Symbol" first with `none` since 1.7.0, as the stop when none is chosen, and not in a search', () => {
    picked = vi.fn()
    const Pick = ({ start }: { start: string }) => {
      const [value, setValue] = useState(start)
      return <SymbolPicker value={value} onChange={(name) => (picked(name), setValue(name))} none />
    }
    const root = show(
      <NexuiLanguage language="de">
        <Pick start="" />
      </NexuiLanguage>,
    )
    const group = getByRole(root, 'radiogroup', { name: 'Symbol' })
    const radios = getAllByRole(group, 'radio')
    expect(radios).toHaveLength(273)
    expect([radios[0]!.getAttribute('aria-label'), radios[0]!.getAttribute('aria-checked'), radios[0]!.tabIndex]).toEqual(['Ohne Symbol', 'true', 0])
    expect(radios.filter((radio) => radio.tabIndex === 0)).toHaveLength(1)
    act(() => fireEvent.click(getByRole(group, 'radio', { name: 'Katze' })))
    expect(picked).toHaveBeenLastCalledWith('cat')
    expect(getByRole(group, 'radio', { name: 'Ohne Symbol' }).tabIndex).toBe(-1)
    act(() => fireEvent.click(getByRole(group, 'radio', { name: 'Ohne Symbol' })))
    expect(picked).toHaveBeenLastCalledWith('')
    typeInto(getByRole(root, 'searchbox'), 'katze')
    expect(queryByRole(group, 'radio', { name: 'Ohne Symbol' })).toBeNull()
    // In a search the stop is the first match, as without `none`.
    expect(getAllByRole(group, 'radio').map((radio) => [radio.dataset.symbol, radio.tabIndex])).toEqual([['cat', 0]])
  })

  it('has no "Ohne Symbol" without `none`', () => {
    const { group } = open({ start: '' })
    expect(queryByRole(group, 'radio', { name: 'Ohne Symbol' })).toBeNull()
    expect(getAllByRole(group, 'radio')[0]!.tabIndex).toBe(0)
  })
})

describe('ColorField (since 1.6.0)', () => {
  function Holder({ start = '', none = false, recentKey }: { start?: string; none?: boolean; recentKey?: string | null }) {
    const [value, setValue] = useState(start)
    return (
      <NexuiLanguage language="de">
        <ColorField value={value} onChange={(color) => {
          chose(color)
          setValue(color)
        }} colors={COLORS} none={none} recentKey={recentKey} />
      </NexuiLanguage>
    )
  }
  let chose = vi.fn()

  function open(props: Parameters<typeof Holder>[0] = {}) {
    chose = vi.fn()
    const root = show(<Holder {...props} />)
    return { root, group: getByRole(root, 'radiogroup', { name: 'Farbe' }), hex: getByRole(root, 'textbox', { name: 'Farbe als #rrggbb' }) }
  }

  it("shows the app's fixed colours (a broken fill left out), the chosen one with a check mark that reads on it", () => {
    const { group } = open({ start: 'honey', none: true })
    const radios = getAllByRole(group, 'radio')
    expect(radios.map((radio) => radio.getAttribute('aria-label'))).toEqual(['Ohne Farbe', 'Honig', 'Blau', 'Türkis'])
    const honey = getByRole(group, 'radio', { name: 'Honig' })
    expect([honey.getAttribute('aria-checked'), honey.tabIndex, honey.dataset.color]).toEqual(['true', 0, 'honey'])
    expect(radios.filter((radio) => radio.tabIndex === 0)).toHaveLength(1)
    const check = honey.querySelector<SVGElement>('[data-testid="color-chosen"]')!
    expect(check.style.color).toBe('black')
    act(() => fireEvent.click(getByRole(group, 'radio', { name: 'Ohne Farbe' })))
    expect(chose).toHaveBeenLastCalledWith('')
    expect(getByRole(group, 'radio', { name: 'Ohne Farbe' }).getAttribute('aria-checked')).toBe('true')
  })

  it('takes an own #rrggbb typed in, keeps it first among the recent ones on this device, and says what is wrong', () => {
    const { root, group, hex } = open({ recentKey: 'test.colors' })
    act(() => {
      fireEvent.change(hex, { target: { value: '#1E3A8A' } })
    })
    act(() => {
      fireEvent.keyDown(hex, { key: 'Enter' })
    })
    expect(chose).toHaveBeenLastCalledWith('#1e3a8a')
    expect(readRecentColors('test.colors')).toEqual(['#1e3a8a'])
    expect(localStorage.getItem('test.colors')).toBe('["#1e3a8a"]')
    const own = getByRole(group, 'radio', { name: 'Eigene Farbe #1e3a8a' })
    expect(own.getAttribute('aria-checked')).toBe('true')
    expect(own.querySelector<SVGElement>('[data-testid="color-chosen"]')!.style.color).toBe('white')
    act(() => {
      fireEvent.change(hex, { target: { value: 'blau' } })
    })
    act(() => {
      fireEvent.focusOut(hex)
    })
    expect(hex.getAttribute('aria-invalid')).toBe('true')
    const alert = getByRole(root, 'alert')
    expect(alert.textContent).toBe(NEXUI_TEXTS.de.colorHexWrong)
    expect(hex.getAttribute('aria-describedby')).toBe(alert.id)
  })

  it('takes the result of the system picker, keeps at most six own colours, and keeps none without a place', () => {
    const { root, group } = open({ recentKey: 'test.colors' })
    const picker = root.querySelector<HTMLInputElement>('[data-testid="color-picker"]')!
    for (const value of ['#000001', '#000002', '#000003', '#000004', '#000005', '#000006', '#000007']) {
      act(() => {
        fireEvent.change(picker, { target: { value } })
      })
    }
    expect(chose).toHaveBeenLastCalledWith('#000007')
    expect(readRecentColors('test.colors')).toHaveLength(RECENT_COLORS)
    expect(readRecentColors('test.colors')[0]).toBe('#000007')
    expect(getAllByRole(group, 'radio')).toHaveLength(3 + RECENT_COLORS)
    shown?.unmount()
    shown = null
    localStorage.clear()
    const off = open({ recentKey: null })
    act(() => {
      fireEvent.change(off.hex, { target: { value: '#123456' } })
    })
    act(() => {
      fireEvent.keyDown(off.hex, { key: 'Enter' })
    })
    expect(chose).toHaveBeenLastCalledWith('#123456')
    expect(localStorage.length).toBe(0)
  })

  it('moves among the swatches with the arrows, Home and End', () => {
    const { group } = open({ start: 'blue', none: true })
    const radios = getAllByRole(group, 'radio')
    const blue = getByRole(group, 'radio', { name: 'Blau' })
    act(() => blue.focus())
    fireEvent.keyDown(blue, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(radios[1])
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    expect(document.activeElement).toBe(radios.at(-1))
    fireEvent.keyDown(document.activeElement!, { key: 'Home' })
    expect(document.activeElement).toBe(radios[0])
  })
})

describe('SymbolColorDialog (since 1.6.0)', () => {
  it('is a dialog with the look on top, stores nothing before "Speichern" and hands over symbol and colour', () => {
    const saved = vi.fn<(value: SymbolColor) => void>()
    const closed = vi.fn()
    show(
      <NexuiLanguage language="de">
        <SymbolColorDialog value={{ symbol: 'folder', color: 'honey' }} colors={COLORS} name="Rezepte" onSave={saved} onClose={closed} recentKey={null} />
      </NexuiLanguage>,
    )
    const dialog = getByRole(document.body, 'dialog', { name: 'Symbol und Farbe' })
    const look = dialog.querySelector<SVGElement>('[data-testid="look-preview"] [data-symbol]')!
    expect([look.dataset.symbol, look.dataset.color]).toEqual(['folder', '#f2c14e'])
    expect(dialog.textContent).toContain('Rezepte')
    const buttons = Array.from(dialog.querySelectorAll<HTMLElement>('button[data-kind]'))
    expect(buttons.map((button) => [button.textContent, button.dataset.kind, button.dataset.icon, button.dataset.size])).toEqual([
      ['Abbrechen', 'secondary', 'X', 'md'],
      ['Speichern', 'primary', 'Check', 'md'],
    ])
    act(() => fireEvent.click(getByRole(dialog, 'radio', { name: 'Katze' })))
    act(() => fireEvent.click(getByRole(dialog, 'radio', { name: 'Blau' })))
    expect(saved).not.toHaveBeenCalled()
    expect(dialog.querySelector<SVGElement>('[data-testid="look-preview"] [data-symbol]')?.dataset.symbol).toBe('cat')
    act(() => fireEvent.click(getByRole(dialog, 'button', { name: 'Speichern' })))
    expect(saved).toHaveBeenCalledWith({ symbol: 'cat', color: 'blue' })
    act(() => fireEvent.click(getByRole(dialog, 'button', { name: 'Abbrechen' })))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(closed).toHaveBeenCalledTimes(2)
  })

  it('shows the problem in red and saves nothing while busy', () => {
    const saved = vi.fn()
    show(
      <SymbolColorDialog value={{ symbol: 'nonsense', color: '' }} onSave={saved} onClose={() => undefined} busy error="Did not work." recentKey={null} />,
    )
    const dialog = getByRole(document.body, 'dialog')
    expect(getByRole(dialog, 'alert').textContent).toBe('Did not work.')
    expect(dialog.querySelector<SVGElement>('[data-testid="look-preview"] [data-symbol]')?.dataset.symbol).toBe('list')
    act(() => fireEvent.submit(dialog.querySelector('form')!))
    expect(saved).not.toHaveBeenCalled()
  })

  it('takes "Ohne Symbol" with `noSymbol` since 1.7.0 and shows the fallback on top for it', () => {
    const saved = vi.fn<(value: SymbolColor) => void>()
    show(
      <NexuiLanguage language="de">
        <SymbolColorDialog value={{ symbol: 'server', color: '' }} noSymbol none fallback="folder" onSave={saved} onClose={() => undefined} recentKey={null} />
      </NexuiLanguage>,
    )
    const dialog = getByRole(document.body, 'dialog')
    act(() => fireEvent.click(getByRole(dialog, 'radio', { name: 'Ohne Symbol' })))
    expect(dialog.querySelector<SVGElement>('[data-testid="look-preview"] [data-symbol]')?.dataset.symbol).toBe('folder')
    act(() => fireEvent.click(getByRole(dialog, 'button', { name: 'Speichern' })))
    expect(saved).toHaveBeenCalledWith({ symbol: '', color: '' })
  })
})

describe('colours as numbers (since 1.6.0)', () => {
  it('reads #rrggbb only, picks black or white on it, and makes an own colour readable on the grounds of the app', () => {
    expect([hexOf('#ABCDEF'), hexOf('abcdef'), hexOf('#abc'), hexOf('blue'), hexOf(null)]).toEqual(['#abcdef', '#abcdef', null, null, null])
    expect([inkOn('#ffffff'), inkOn('#000000'), inkOn('#f2c14e'), inkOn('#1e3a8a')]).toEqual(['black', 'white', 'black', 'white'])
    const grounds = ['#ffffff', '#101016']
    expect(readableColor('#3a84d0', grounds)).toBe('#3a84d0')
    const pale = readableColor('#fffbe0', grounds)
    expect(pale).not.toBe('#fffbe0')
    expect(hexOf(pale)).toBe(pale)
    expect(readableColor('#fffbe0', [])).toBe('#fffbe0')
  })
})
