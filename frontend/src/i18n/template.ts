/**
 * The template for a new language (Server › General › Languages, `LanguagesCard template`): nexpaper's English texts,
 * and under `_module` the English table of every shared module that takes its words through `ownTexts` (ui 1.4.0,
 * sprachen 1.1.0), by the name the module gives there. An operator's file then reaches the cards of the modules too
 * (nexmail Issue #24). The module keeps only what a language file may carry (sprachen 1.0.2, `textsOnly`): nexpaper's
 * English holds a few lists (the weekdays and months of the deadlines, the search help of the archive), which a
 * language file shows in English. ⚠️ Every such module belongs here: `nexsprachen.module.test.ts` reads `vendor/` and
 * finds one that is missing. Its own file, so that only the settings load the tables.
 */
import { DEVICE_TEXTS } from '../vendor/nexgeraete/geraete'
import { KI_TEXTS } from '../vendor/nexki/ki'
import { LOG_TEXTS } from '../vendor/nexlog/log'
import { MCP_TEXTS } from '../vendor/nexmcp/mcp'
import { POST_TEXTS } from '../vendor/nexpost/mailserver'
import { KEY_TEXTS } from '../vendor/nexschluessel/schluessel'
import { SICHERUNG_TEXTS } from '../vendor/nexsicherung/sicherung'
import { SPRACHEN_TEXTS, withModules } from '../vendor/nexsprachen/sprachen'
import { SHARE_TEXTS } from '../vendor/nexteilen/teilen'
import { NEXUI_TEXTS } from '../vendor/nexui/texts'
import { UPDATES_TEXTS } from '../vendor/nexupdates/updates'
import { VERBINDEN_TEXTS } from '../vendor/nexverbinden/verbinden'
import { SHIPPED } from '.'

/** The English table of each module, by its name in `ownTexts`. */
export const MODULE_TABLES: Record<string, unknown> = {
  ui: NEXUI_TEXTS.en,
  geraete: DEVICE_TEXTS.en,
  ki: KI_TEXTS.en,
  log: LOG_TEXTS.en,
  mcp: MCP_TEXTS.en,
  post: POST_TEXTS.en,
  schluessel: KEY_TEXTS.en,
  sicherung: SICHERUNG_TEXTS.en,
  sprachen: SPRACHEN_TEXTS.en,
  teilen: SHARE_TEXTS.en,
  updates: UPDATES_TEXTS.en,
  verbinden: VERBINDEN_TEXTS.en,
}

/** nexpaper's English texts with the modules' words under `_module`. */
export const TEMPLATE: Record<string, unknown> = withModules(SHIPPED.en.texts, MODULE_TABLES)
