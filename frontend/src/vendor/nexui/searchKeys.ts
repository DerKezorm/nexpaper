/** The keys of the search field (since 1.5.0), apart from `SearchField.tsx` so that it exports only components. */

/** Whether the key is a search shortcut: Ctrl or ⌘ with one of the letters, without Shift and Alt. */
export function isSearchShortcut(
  event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'key'>,
  keys: readonly string[] = ['k'],
): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false
  return keys.includes(event.key.toLowerCase())
}
