// The module's words in the language of the ui kit. Copied unchanged into frontend/src/vendor/nexschluessel/ by
// bauplaene/schluessel/tools/sync.py; changed only there.
import { languageOf, ownTexts, useNexuiLanguage } from '../nexui'
import { KEY_TEXTS, type KeyTexts } from './schluessel'

/** The module's words in the kit's language (or the one given). */
export function useKeyTexts(language?: string): { texts: KeyTexts; code: 'de' | 'en' | 'fr' } {
  // Since ui 1.4.0: the kit's language, and the operator's own words over the table (sprachen 1.1.0).
  const kitCode = useNexuiLanguage()
  const code = language ? languageOf(language) : kitCode
  return { texts: ownTexts('schluessel', KEY_TEXTS[code], language), code }
}
