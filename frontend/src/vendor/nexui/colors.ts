/**
 * Since 1.6.0: an own colour (`#rrggbb`) as nexnotes' and nextasks' `lib/color.ts` read and draw it, and the own
 * colours used last on this device (nextasks' and nexnotes' `ColorField`). The kit has no colour of its own (README,
 * "Farben"): the fixed colours and the page's grounds always come from the app; here is only the arithmetic.
 */
import { useSyncExternalStore } from 'react'

const HEX = /^#[0-9a-f]{6}$/

/** `#RRGGBB` or `rrggbb` (with or without the #) as stored, lower case; null for anything else (short forms, names,
 * `var(…)`, a word). */
export function hexOf(text: string | null | undefined): string | null {
  if (typeof text !== 'string') return null
  const value = text.trim().toLowerCase()
  const full = value.startsWith('#') ? value : `#${value}`
  return HEX.test(full) ? full : null
}

const VARIABLE = /^var\(--[a-z0-9-]+\)$/i

/** A colour the kit puts into a style: `#rrggbb` (lower case) or a CSS variable of the page (`var(--…)`); undefined
 * for anything else, so that no stored text reaches a style as it is. */
export function symbolColor(color: string | null | undefined): string | undefined {
  if (typeof color !== 'string') return undefined
  const value = color.trim()
  if (value.startsWith('#')) return hexOf(value) ?? undefined
  return VARIABLE.test(value) ? value : undefined
}

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number]
}

function toHex(values: readonly number[]): string {
  return '#' + values.map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')).join('')
}

/** Where the system's colour picker starts when nothing is chosen: a middle grey, written as numbers (the kit names
 * no colour of its own). */
export const PICKER_START = toHex([128, 128, 128])

/** Relative luminance after WCAG 2 (0 for black, 1 for white). */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The contrast of two colours after WCAG 2 (1 to 21). */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

/** Black or white, whichever reads better on a fill of `hex` (the check mark on a chosen colour). */
export function inkOn(hex: string): 'black' | 'white' {
  const own = luminance(hex)
  // Contrast to black is (L + 0.05) / 0.05, to white 1.05 / (L + 0.05).
  return (own + 0.05) / 0.05 >= 1.05 / (own + 0.05) ? 'black' : 'white'
}

function mix(hex: string, toward: readonly number[], share: number): string {
  const own = channels(hex)
  return toHex(own.map((value, index) => value + ((toward[index] ?? value) - value) * share))
}

/**
 * The own colour as a symbol or a stripe shows it: itself when it stands out from every ground of the app's page
 * (`grounds`, `#rrggbb`, light and dark) by at least 3:1 (WCAG for graphics), else lightened or darkened just as far
 * as needed. The hue stays. Without grounds, or for something that is no colour, it comes back as it was.
 */
export function readableColor(hex: string, grounds: readonly string[]): string {
  const own = hexOf(hex)
  const list = grounds.map(hexOf).filter((ground): ground is string => ground !== null)
  if (!own || list.length === 0) return hex
  const reads = (value: string) => list.every((ground) => contrast(value, ground) >= 3)
  if (reads(own)) return own
  // Too dark for the dark grounds: toward white until it stands out from them; too light for the light ones: toward
  // black. Each grows steadily with the share, so halving finds it.
  const dark = luminance(own) < 0.2
  const toward = dark ? [255, 255, 255] : [0, 0, 0]
  const side = list.filter((ground) => (luminance(ground) < 0.5) === dark)
  const enough = (value: string) => side.every((ground) => contrast(value, ground) >= 3)
  let low = 0
  let high = 1
  for (let step = 0; step < 24; step++) {
    const middle = (low + high) / 2
    if (enough(mix(own, toward, middle))) high = middle
    else low = middle
  }
  return mix(own, toward, high)
}

// --- The own colours used last on this device ---------------------------------------------------------------------

/** How many own colours a device keeps at hand (nexnotes, nextasks). */
export const RECENT_COLORS = 6

/** Where the kit keeps them when the app names no place of its own. */
export const RECENT_COLORS_KEY = 'nexui.colors.recent'

const listeners = new Set<() => void>()
/** What was read or set in this page load, so every field sees the same at once (and a blocked storage still works
 * until the page is reloaded). */
const cache = new Map<string, string[]>()

function parseRecent(raw: string | null): string[] {
  try {
    const list: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(list)) return []
    const found: string[] = []
    for (const item of list) {
      const hex = hexOf(String(item))
      if (hex && !found.includes(hex)) found.push(hex)
    }
    return found.slice(0, RECENT_COLORS)
  } catch {
    return []
  }
}

/** The own colours kept under `key` in this browser, the last one used first. */
export function readRecentColors(key: string): string[] {
  const known = cache.get(key)
  if (known) return known
  let raw: string | null
  try {
    raw = localStorage.getItem(key)
  } catch {
    raw = null
  }
  const list = parseRecent(raw)
  cache.set(key, list)
  return list
}

/** Puts `hex` first in the list under `key` (at most `RECENT_COLORS`); something that is no colour is left out. */
export function rememberColor(key: string, hex: string): void {
  const own = hexOf(hex)
  if (!own) return
  const list = [own, ...readRecentColors(key).filter((item) => item !== own)].slice(0, RECENT_COLORS)
  cache.set(key, list)
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    // Holds until the page is reloaded.
  }
  for (const listener of [...listeners]) listener()
}

/** For tests: as after a fresh page load. */
export function forgetRecentColors(): void {
  cache.clear()
}

const NONE: string[] = []

/** The own colours kept under `key`, following every change; none while `key` is null. */
export function useRecentColors(key: string | null): string[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => (key ? readRecentColors(key) : NONE),
    () => NONE,
  )
}
