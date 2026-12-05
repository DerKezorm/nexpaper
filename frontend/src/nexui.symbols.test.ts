// Vorlage nexui 1.6.0
/**
 * Every symbol and colour choice of the app is the kit's (since ui 1.6.0): `SymbolPicker`, `ColorField`,
 * `SymbolColorDialog`, `SymbolMark` and the one catalogue of 260 symbols, so every nex app picks symbols and colours the
 * same way, from the same symbols. Red names every file of the app that still defines a picker, a colour field or a
 * catalogue of its own (a `function`/`const` named `SymbolPicker`, `ColorField`, `SymbolColorDialog` or `findSymbols`,
 * or a `SYMBOL_GROUPS` list). A file the app keeps on purpose goes into KEPT with the reason. Copied once by
 * `bauplaene/ui/tools/sync.py`; then the app's file (KEPT is the app's part).
 *
 * Limit: a picker under another name is not found; it moves to the kit all the same. Colour choices that are not the
 * colour of a thing (the fill of a shape, the background of a board) are no `ColorField` and stay the app's.
 */
import { describe, expect, it } from 'vitest'

type Fs = {
  readFileSync: (file: string, encoding: string) => string
  readdirSync: (folder: string) => string[]
  statSync: (path: string) => { isDirectory: () => boolean }
  existsSync: (path: string) => boolean
}
// Loaded by name at run time: the app's TypeScript knows no node types.
const fsName = 'node:fs'
const fs = (await import(/* @vite-ignore */ fsName)) as Fs

// APP: own pickers or catalogues kept on purpose: the path under src/ and why (empty is the rule).
const KEPT: Record<string, string> = {}

/** vitest runs in the app's frontend/ folder. */
const SOURCE = 'src'
const SKIP = new Set(['vendor', 'node_modules', '__tests__', '__mocks__'])
const OWN_PICKER = /\b(?:function|const|let|class)\s+(?:SymbolPicker|ColorField|SymbolColorDialog|findSymbols)\b|\bSYMBOL_GROUPS\s*(?::[^=\n]*)?=/

function sources(folder: string): string[] {
  return fs.readdirSync(folder).flatMap((name) => {
    const path = `${folder}/${name}`
    if (fs.statSync(path).isDirectory()) return SKIP.has(name) ? [] : sources(path)
    return /\.[jt]sx?$/.test(name) && !/\.(test|spec)\.[jt]sx?$/.test(name) && !name.endsWith('.d.ts') ? [path] : []
  })
}

/** The source without its comments (a note may name `SymbolPicker`). */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

describe('symbols and colours (nexui 1.6.0)', () => {
  it("every symbol and colour choice of the app is the kit's", () => {
    const own = sources(SOURCE)
      .filter((path) => OWN_PICKER.test(code(fs.readFileSync(path, 'utf8'))))
      .map((path) => path.slice(SOURCE.length + 1))
      .filter((path) => !(path in KEPT))
    expect(own, 'symbol pickers, colour fields or symbol lists of their own instead of the ones from vendor/nexui').toEqual([])
  })

  it('every file kept on purpose is still there and says why', () => {
    for (const [path, why] of Object.entries(KEPT)) {
      expect(fs.existsSync(`${SOURCE}/${path}`), path).toBe(true)
      expect(why.trim(), path).not.toBe('')
    }
  })
})
