// Vorlage nexsprachen 1.1.0
/**
 * Since sprachen 1.1.0 (with ui 1.4.0, nexmail Issue #24): the language template carries the words of every module
 * the app copied, under `_module`, and an added language reaches the modules' cards. Before, the template held only
 * the app's own texts, and the cards of geraete, log, mcp, the ui kit … stayed English in every added language.
 *
 * Copied once by bauplaene/sprachen/tools/sync.py to `frontend/src/nexsprachen.module.test.ts`; then the app's file.
 * Fill in the places marked APP.
 */
import { afterEach, describe, expect, it } from 'vitest'

import { MODULE_TABLES, TEMPLATE as NEXPAPER_TEMPLATE } from './i18n/template'
import { ownTexts, setOwnModuleTexts } from './vendor/nexui'
import { MAX_KB, MODULE_KEY, languageForModules, moduleTextsOf, textsOnly } from './vendor/nexsprachen/sprachen'

// APP: the template the page hands `LanguagesCard template` (built with `withModules`), and the English table each
// module hands `ownTexts`, by the module's name (`ui`: NEXUI_TEXTS.en, `geraete`: DEVICE_TEXTS.en …).
// nexpaper: `TEMPLATE` and `MODULE_TABLES` of i18n/template.ts (Server › General › Languages, ServerCards.tsx).
const TEMPLATE: Record<string, unknown> = NEXPAPER_TEMPLATE
const TABLES: Record<string, unknown> = MODULE_TABLES

type Fs = {
  readFileSync: (file: string, encoding: string) => string
  readdirSync: (folder: string) => string[]
  statSync: (path: string) => { isDirectory: () => boolean }
}
// Loaded by name at run time: the page's TypeScript knows no Node types. vitest runs in frontend/.
const fsName = 'node:fs'
const fs = (await import(/* @vite-ignore */ fsName)) as Fs
const VENDOR = 'src/vendor'

/** Every name a copied module hands `ownTexts`, read from its sources. */
function namesInVendor(): Set<string> {
  const names = new Set<string>()
  for (const module of fs.readdirSync(VENDOR)) {
    const folder = `${VENDOR}/${module}`
    if (!fs.statSync(folder).isDirectory()) continue
    for (const file of fs.readdirSync(folder)) {
      if (!/\.tsx?$/.test(file) || /\.test\./.test(file)) continue
      for (const found of fs.readFileSync(`${folder}/${file}`, 'utf-8').matchAll(/ownTexts\(\s*'([a-z]+)'/g)) names.add(found[1])
    }
  }
  return names
}

/** Every path to a text in a table ("cards.title"). */
function paths(tree: unknown, prefix = ''): string[] {
  if (typeof tree === 'string') return [prefix]
  if (!tree || typeof tree !== 'object' || Array.isArray(tree)) return []
  return Object.entries(tree as Record<string, unknown>).flatMap(([key, value]) => paths(value, prefix ? `${prefix}.${key}` : key))
}

afterEach(() => setOwnModuleTexts(null, null))

describe('the language template carries every module (sprachen 1.1.0)', () => {
  it('names every module that takes its words through ownTexts', () => {
    const group = moduleTextsOf(TEMPLATE) ?? {}
    const missing = [...namesInVendor()].filter((name) => !(name in group))
    expect(missing).toEqual([])
    expect(Object.keys(TABLES).sort()).toEqual(Object.keys(group).sort())
  })

  it('lacks no text of a module, as the file a translator gets', () => {
    const group = moduleTextsOf(textsOnly(TEMPLATE)) ?? {}
    for (const [name, table] of Object.entries(TABLES)) {
      const there = new Set(paths(group[name]))
      expect(paths(table).filter((one) => !there.has(one)), name).toEqual([])
    }
  })

  it('stays under the size the server takes', () => {
    const file = JSON.stringify({ _meta: { name: 'Nederlands' }, ...textsOnly(TEMPLATE) }, null, 2)
    expect(new TextEncoder().encode(file).length).toBeLessThanOrEqual(MAX_KB * 1024)
  })
})

describe('an added language reaches the modules', () => {
  it('puts the file words over a module table, only the keys the module has, and takes them back', () => {
    const [name, table] = Object.entries(TABLES)[0]
    const [first] = paths(table)
    const file: Record<string, unknown> = {}
    let place = file
    const parts = first.split('.')
    for (const part of parts.slice(0, -1)) place = (place[part] = {}) as Record<string, unknown>
    place[parts[parts.length - 1]] = 'Vertaald'
    languageForModules('nl', { [MODULE_KEY]: { [name]: { ...file, notAKey: 'x' } } })
    const shown = ownTexts(name, table) as Record<string, unknown>
    expect(parts.reduce<unknown>((at, part) => (at as Record<string, unknown>)[part], shown)).toBe('Vertaald')
    expect('notAKey' in shown).toBe(false)
    expect(ownTexts(name, table, 'de')).toBe(table)
    languageForModules(null, null)
    expect(ownTexts(name, table)).toBe(table)
  })
})
