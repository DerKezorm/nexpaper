/**
 * Since 1.6.0: looking up and searching the symbols of `symbolCatalogue.ts` (from nexnotes' `lib/symbolLook.ts` and
 * nextasks' `lib/look.ts`). A stored symbol is a lucide name (`list-checks`); a name the catalogue does not hold is
 * never drawn as given, it falls back to a symbol of the catalogue.
 */
import type { LucideIcon } from 'lucide-react'

import { NEXLORE_NAMES, NEXTASKS_NAMES, SYMBOLS, type SymbolEntry } from './symbolCatalogue'

export { NEXLORE_NAMES, NEXTASKS_NAMES, SYMBOL_GROUPS, SYMBOLS } from './symbolCatalogue'
export type { SymbolEntry, SymbolGroup } from './symbolCatalogue'

/** The symbol a thing shows when it has none or one the catalogue does not know (nextasks' default). */
export const DEFAULT_SYMBOL = 'list'

const BY_NAME = new Map(SYMBOLS.map((entry) => [entry.name, entry]))
const BY_NEXNOTES = new Map(SYMBOLS.filter((entry) => entry.was).map((entry) => [entry.was as string, entry.name]))

/** True for a name of the catalogue (a lucide name), false for anything else. */
export function isSymbol(name: string | null | undefined): name is string {
  return typeof name === 'string' && BY_NAME.has(name)
}

/** The drawing of a symbol; null for an empty or unknown name. */
export function symbolIcon(name: string | null | undefined): LucideIcon | null {
  return (name ? BY_NAME.get(name)?.icon : undefined) ?? null
}

/** The name to draw: `name` when the catalogue holds it, else `fallback` (when it holds that), else `list`. */
export function symbolOrDefault(name: string | null | undefined, fallback: string = DEFAULT_SYMBOL): string {
  if (isSymbol(name)) return name
  return isSymbol(fallback) ? fallback : DEFAULT_SYMBOL
}

/** The symbol to draw and its name: `name` when the catalogue holds it, else the fallback (see `symbolOrDefault`). */
export function symbolOf(name: string | null | undefined, fallback: string = DEFAULT_SYMBOL): { Icon: LucideIcon; name: string } {
  const shown = symbolOrDefault(name, fallback)
  const entry = BY_NAME.get(shown) ?? BY_NAME.get(DEFAULT_SYMBOL)!
  return { Icon: entry.icon, name: entry.name }
}

/**
 * The lucide name for a symbol an app stored before 1.6.0 under its own short name: `nexnotes` (also nextime and
 * nexfolk: `checklist`, `book` = the open book, `book-closed`) or `nextasks` (the shared list `symbole.json` of its
 * iPhone app: `idea`, `book` = the closed book, `open`). Null for a name neither list knew. Only for moving stored data
 * once: a lucide name is not an old name (`phone` was the smartphone, the lucide `phone` is the call).
 * Since 1.7.0 `nexlore`: its 24 own names (`NEXLORE_NAMES`, `home`, `idea`, `template`) and `l:` with a lucide name
 * (`l:server` is `server`); a lucide name the catalogue does not hold is null, as is a bare name of no list.
 */
export function symbolFromAppName(name: string, app: 'nexnotes' | 'nextasks' | 'nexlore'): string | null {
  if (app === 'nexlore') {
    if (Object.hasOwn(NEXLORE_NAMES, name)) return NEXLORE_NAMES[name] ?? null
    if (name.startsWith('l:')) return BY_NAME.has(name.slice(2)) ? name.slice(2) : null
    return null
  }
  if (app === 'nextasks' && name in NEXTASKS_NAMES) return NEXTASKS_NAMES[name] ?? null
  const moved = BY_NEXNOTES.get(name)
  if (moved) return moved
  return BY_NAME.has(name) ? name : null
}

/** Lower case without accents, so that "kuhl" finds "Kühlschrank" and "cafe" finds "Café". */
export function plainWords(text: string): string {
  return text
    .toLowerCase()
    .replaceAll('ß', 'ss')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
}

/**
 * The symbols a search finds: every word typed starts a word of the symbol, among its names (`names`: the names in
 * words a search should know, such as the page's language, German and English) and its search words in German and
 * English. Nothing typed finds all, in the catalogue's order.
 */
export function findSymbols(query: string, names: (entry: SymbolEntry) => string = () => ''): readonly SymbolEntry[] {
  const parts = plainWords(query).split(/[\s-]+/).filter(Boolean)
  if (parts.length === 0) return SYMBOLS
  return SYMBOLS.filter((entry) => {
    const own = plainWords(`${names(entry)} ${entry.words}`).split(/[\s-]+/)
    return parts.every((part) => own.some((word) => word.startsWith(part)))
  })
}
