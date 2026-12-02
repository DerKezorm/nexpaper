// Vorlage nexui 1.5.0
/**
 * Every search field of the app is the kit's `SearchField` (since ui 1.5.0, nexmail issue #26): an X empties it as soon
 * as there are words, Escape too, the focus stays in the field, on a phone as well. Red names every file of the app
 * that still builds a search field of its own (`type="search"` or `role="searchbox"` in its sources) instead. A field
 * the app keeps on purpose goes into KEPT with the reason. Copied once by `bauplaene/ui/tools/sync.py`; then the app's
 * file (KEPT is the app's part).
 *
 * Limit: a search the app builds as a plain text field (`type="text"`) is not found; it moves to `SearchField` all the
 * same (nextasks, nexfolk).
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

// APP: own search fields kept on purpose: the path under src/ and why (empty is the rule).
const KEPT: Record<string, string> = {}

/** vitest runs in the app's frontend/ folder. */
const SOURCE = 'src'
const SKIP = new Set(['vendor', 'node_modules', '__tests__', '__mocks__'])
const OWN_SEARCH = /\btype\s*=\s*(?:"search"|'search'|\{\s*["'`]search["'`]\s*\})|\brole\s*=\s*(?:"searchbox"|'searchbox')/

function sources(folder: string): string[] {
  return fs.readdirSync(folder).flatMap((name) => {
    const path = `${folder}/${name}`
    if (fs.statSync(path).isDirectory()) return SKIP.has(name) ? [] : sources(path)
    return /\.[jt]sx?$/.test(name) && !/\.(test|spec)\.[jt]sx?$/.test(name) && !name.endsWith('.d.ts') ? [path] : []
  })
}

/** The source without its comments (a note may name `type="search"`). */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

describe('search fields (nexui 1.5.0)', () => {
  it("every search field of the app is the kit's SearchField", () => {
    const own = sources(SOURCE)
      .filter((path) => OWN_SEARCH.test(code(fs.readFileSync(path, 'utf8'))))
      .map((path) => path.slice(SOURCE.length + 1))
      .filter((path) => !(path in KEPT))
    expect(own, 'search fields of their own instead of SearchField from vendor/nexui').toEqual([])
  })

  it('every field kept on purpose is still there and says why', () => {
    for (const [path, why] of Object.entries(KEPT)) {
      expect(fs.existsSync(`${SOURCE}/${path}`), path).toBe(true)
      expect(why.trim(), path).not.toBe('')
    }
  })
})
