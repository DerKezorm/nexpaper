/**
 * Since 1.1.0: the kit's own words, in German, English and French (since 1.8.0 Italian too). Everything else (titles, labels, the app's sentences)
 * comes from the caller. Which language: the one a `NexuiLanguage` above says, else the page's (`<html lang>`), else
 * English. A caller may still hand over its own words for a part (`texts` on `AboutPage` and `NotifyWays`).
 *
 * `{app}`, `{version}`, `{name}` are filled by the kit; `{things}` is the app's word for what its accounts keep as
 * subject or object ("Kalender"), `{thingsDative}` the same after a word that asks for the dative ("Kalendern"; since
 * E34; in English and French both the same: "calendars").
 *
 * `areas` holds the title and line of each shared area of the settings (plan "Einstellungen", the table under
 * "Navigation"); an app's own areas keep their own words.
 */
import { createContext, createElement, useContext, type ReactNode } from 'react'

import { SYMBOL_WORDS_DE, SYMBOL_WORDS_EN, SYMBOL_WORDS_FR, SYMBOL_WORDS_IT } from './symbolWords'

export type NexuiLanguageCode = 'de' | 'en' | 'fr'

/**
 * Since 1.8.0: the kit's words in Italian too (nexpaper). `NexuiLanguageCode`, `languageOf` and `useNexuiLanguage` stay
 * with the three languages of before, Italian as English, so a module whose tables have no Italian builds and shows
 * English as before; a module with Italian words takes `KitLanguageCode`, `kitLanguageOf` and `useKitLanguage`.
 */
export type KitLanguageCode = NexuiLanguageCode | 'it'

const DE = {
  copy: 'Kopieren',
  copied: 'Kopiert',
  remove: 'Entfernen',
  removeName: '{name} entfernen',
  settings: 'Einstellungen',
  groupAccount: 'Mein Konto',
  groupServer: 'Server',
  aboutApp: 'Über {app}',
  nexWordmark: 'nex-Apps',
  backToList: 'Einstellungen',
  themeLabel: 'Hell oder dunkel',
  themeLight: 'Hell',
  themeDark: 'Dunkel',
  themeSystem: 'Wie das System',
  themeHint: 'Gilt auf allen deinen Geräten. „Wie das System“ folgt dem Gerät.',
  appearance: 'Aussehen',
  aboutVersion: 'Version',
  aboutNewer: 'Version {version} ist erschienen',
  aboutWhatsNew: 'Was ist neu',
  aboutWhatsNewButton: 'Neu in {app} {version}',
  aboutLicence: 'Lizenz',
  aboutSource: 'Quelltext',
  aboutReleases: 'Veröffentlichungen',
  aboutReleasesLink: 'Alle Versionen und was sich geändert hat',
  aboutProject: 'Projektseite',
  aboutReport: 'Einen Fehler gefunden?',
  aboutReportLink: 'Auf GitHub melden',
  updatesTitle: 'Aktualisierungen',
  updatesText: 'Ob es eine neuere Version von {app} gibt.',
  updatesDaily: 'Einmal am Tag nachsehen',
  updatesDailyHint: 'Fragt GitHub nach der neuesten Veröffentlichung. Aus: nur, wenn du den Knopf drückst.',
  updatesNow: 'Jetzt nachsehen',
  updatesNotYet: 'Noch nicht nachgesehen.',
  updatesOff: 'Das tägliche Nachsehen ist aus.',
  updatesCurrent: 'Das ist die neueste Version.',
  updatesNone: 'Noch keine Veröffentlichung gefunden.',
  updatesToRelease: 'Was neu ist',
  updatesCheckedAt: 'zuletzt nachgesehen {when}',
  updatesWhatGoesOut:
    'Hinaus geht nur die Frage: eine Anfrage an api.github.com nach der neuesten Veröffentlichung von {app}, ohne Namen, Inhalte oder Einstellungen. Es ist der einzige Ruf, den {app} von sich aus macht.',
  builtWith: 'Gebaut mit',
  whatsNewWhere: 'Wo:',
  whatsNewDone: 'Verstanden',
  // Since 1.2.0 (module wasneu): the banner after an update, several versions in one window, the earlier ones.
  whatsNewBanner: '{app} {version} ist da.',
  whatsNewShow: 'Was ist neu?',
  whatsNewPutAway: 'Ausblenden',
  whatsNewSince: 'Neu in {app} seit deinem letzten Besuch',
  whatsNewAll: 'Was ist neu in {app}',
  whatsNewVersion: 'Version {version}',
  whatsNewEarlier: 'Frühere Versionen',
  whatsNewOperator: 'Für Betreiber',
  close: 'Schließen',
  // Since 1.5.0 (nexmail issue #26): the X of the search field, and its shortcut (`{key}` Ctrl or ⌘).
  searchClear: 'Suche leeren',
  searchCtrl: 'Strg',
  searchShortcut: '{key} {letter}',
  // Since 1.6.0: the symbol and the colour of a thing (SymbolPicker, ColorField, SymbolColorDialog), as nexnotes and
  // nextasks said it; `symbols` holds the names of the symbols and their groups (symbolWords.ts).
  symbolLabel: 'Symbol',
  symbolSearch: 'Symbol suchen, etwa Einkauf oder Hund',
  symbolNone: 'Kein Symbol gefunden.',
  // Since 1.7.0: the choice of no symbol of its own (`SymbolPicker none`), the app's own mark stands in.
  symbolWithout: 'Ohne Symbol',
  colorLabel: 'Farbe',
  colorNone: 'Ohne Farbe',
  colorOwn: 'Eigene Farbe {hex}',
  colorPick: 'Farbe wählen',
  colorCustom: 'Eigene Farbe',
  colorHex: 'Farbe als #rrggbb',
  colorHexWrong: 'Gib die Farbe als #rrggbb an: # und sechs Zeichen aus 0–9 und a–f.',
  symbolColorTitle: 'Symbol und Farbe',
  cancel: 'Abbrechen',
  save: 'Speichern',
  symbols: SYMBOL_WORDS_DE,
  // Since 1.1.2 (E65): a moment of today or yesterday (`formatMoment`).
  today: 'heute',
  yesterday: 'gestern',
  notifyTitle: 'Auf welchem Weg',
  notifyMail: 'Mail',
  notifyConfirmed: 'bestätigt',
  notifyUnconfirmed: 'nicht bestätigt',
  notifyChangeInProfile: 'Im Profil ändern',
  notifyThisBrowser: 'Dieser Browser',
  notifyOn: 'An',
  notifyOff: 'Aus',
  notifyTurnOn: 'Mitteilungen einschalten',
  notifyTurnOff: 'Ausschalten',
  notifyProbe: 'Probemeldung schicken',
  notifyBrowsers: 'Browser mit Mitteilungen',
  notifyNoBrowsers: 'Noch kein Browser.',
  notifyCurrent: 'Dieser Browser',
  notifyDevices: 'iPhone und iPad',
  notifyDevicesHint: 'Mitteilungen aufs iPhone und iPad kommen über die App; verbunden wird sie unter „Verbindungen“.',
  notifyToConnections: 'Zu den Verbindungen',
  // Since 1.1.3 (U-3): the parts of Server › General an app has, for its line (`areaText` with `parts`). Since 1.2.1
  // `interfaces` and `nexApps` stand under Server › Verbindungen; they stay here only so an app not yet moved still builds.
  generalParts: {
    limits: 'Grenzen',
    features: 'Funktionen für alle Konten',
    interfaces: 'Schnittstellen',
    nexApps: 'andere nex-Apps',
    webPush: 'Web Push',
    languages: 'eigene Sprachen',
  },
  and: ' und ',
  areas: {
    'profile': { title: 'Profil', text: 'Bild, Name, Mailadresse, Sprache und Rolle deines Kontos.' },
    'security': { title: 'Sicherheit', text: 'Passwort, zweiter Faktor, Passkeys, Anmeldeanbieter und wo du angemeldet bist.' },
    'appearance': { title: 'Darstellung', text: 'Hell oder dunkel und wie {app} bei dir aussieht.' },
    'notifications': { title: 'Benachrichtigungen', text: 'Was dich auf welchem Weg erreicht.' },
    'connections': { title: 'Verbindungen', text: 'Geräte, andere Apps, API-Schlüssel und KI-Werkzeuge, die mit deinen {thingsDative} arbeiten.' },
    'general': { title: 'Allgemein', text: 'Grenzen, Funktionen für alle Konten und eigene Sprachen.' },
    // Since 1.2.1 (E67, decided 27.11.2026): Server › Verbindungen, the operator's mirror of My account › Verbindungen
    // with the cards "Andere nex-Apps" and "Schnittstellen"; its own slug, `connections` is the account's.
    'server-connections': { title: 'Verbindungen', text: 'Wie sich andere nex-Apps, Programme und KI-Werkzeuge mit {app} verbinden.' },
    'sign-in': { title: 'Anmeldung', text: 'Wie sich alle anmelden: Passwort, öffentliche Adresse, zweiter Faktor und Anbieter.' },
    'mail': { title: 'Mail', text: 'Der Mailserver, über den {app} Einladungen, Links und Benachrichtigungen verschickt.' },
    'storage': { title: 'Speicher und Sicherung', text: 'Der belegte Platz und die Sicherungen des Servers.' },
    'accounts': { title: 'Konten', text: 'Wer {app} nutzt, mit Rolle, offene Einladungen und die API-Schlüssel aller Konten.' },
    'log': { title: 'Log', text: 'Was der Server mitschreibt, zum Nachsehen bei Fehlern.' },
    'about': { title: 'Über {app}', text: 'Version, Lizenz, Herkunft und ob es eine neuere Version gibt.' },
    'ai-provider': { title: 'KI-Anbieter', text: '' },
  },
}

export type NexuiTexts = typeof DE

const EN: NexuiTexts = {
  copy: 'Copy',
  copied: 'Copied',
  remove: 'Remove',
  removeName: 'Remove {name}',
  settings: 'Settings',
  groupAccount: 'My account',
  groupServer: 'Server',
  aboutApp: 'About {app}',
  nexWordmark: 'nex apps',
  backToList: 'Settings',
  themeLabel: 'Light or dark',
  themeLight: 'Light',
  themeDark: 'Dark',
  themeSystem: 'As the system',
  themeHint: 'Applies on all your devices. “As the system” follows the device.',
  appearance: 'Look',
  aboutVersion: 'Version',
  aboutNewer: 'Version {version} is out',
  aboutWhatsNew: "What's new",
  aboutWhatsNewButton: 'New in {app} {version}',
  aboutLicence: 'Licence',
  aboutSource: 'Source code',
  aboutReleases: 'Releases',
  aboutReleasesLink: 'All versions and what changed',
  aboutProject: 'Project page',
  aboutReport: 'Found a problem?',
  aboutReportLink: 'Report it on GitHub',
  updatesTitle: 'Updates',
  updatesText: 'Whether a newer version of {app} is out.',
  updatesDaily: 'Check once a day',
  updatesDailyHint: 'Asks GitHub for the newest release. Off: only when you press the button.',
  updatesNow: 'Check now',
  updatesNotYet: 'Not checked yet.',
  updatesOff: 'The daily check is off.',
  updatesCurrent: 'This is the newest version.',
  updatesNone: 'No release found yet.',
  updatesToRelease: 'What is new',
  updatesCheckedAt: 'last checked {when}',
  updatesWhatGoesOut:
    'Only the question goes out: a request to api.github.com for the newest release of {app}, with no names, content or settings. It is the only call {app} makes on its own.',
  builtWith: 'Built with',
  whatsNewWhere: 'Where:',
  whatsNewDone: 'Got it',
  whatsNewBanner: '{app} {version} is here.',
  whatsNewShow: "What's new?",
  whatsNewPutAway: 'Dismiss',
  whatsNewSince: 'New in {app} since your last visit',
  whatsNewAll: "What's new in {app}",
  whatsNewVersion: 'Version {version}',
  whatsNewEarlier: 'Earlier versions',
  whatsNewOperator: 'For operators',
  close: 'Close',
  // Since 1.5.0 (nexmail issue #26): the X of the search field, and its shortcut (`{key}` Ctrl or ⌘).
  searchClear: 'Clear search',
  searchCtrl: 'Ctrl',
  searchShortcut: '{key} {letter}',
  symbolLabel: 'Symbol',
  symbolSearch: 'Search symbols, such as shopping or dog',
  symbolNone: 'No symbol found.',
  symbolWithout: 'No symbol',
  colorLabel: 'Colour',
  colorNone: 'No colour',
  colorOwn: 'Own colour {hex}',
  colorPick: 'Pick a colour',
  colorCustom: 'Own colour',
  colorHex: 'Colour as #rrggbb',
  colorHexWrong: 'Enter the colour as #rrggbb: # and six characters from 0–9 and a–f.',
  symbolColorTitle: 'Symbol and colour',
  cancel: 'Cancel',
  save: 'Save',
  symbols: SYMBOL_WORDS_EN,
  // Since 1.1.2 (E65): a moment of today or yesterday (`formatMoment`).
  today: 'today',
  yesterday: 'yesterday',
  notifyTitle: 'Which way',
  notifyMail: 'Mail',
  notifyConfirmed: 'confirmed',
  notifyUnconfirmed: 'not confirmed',
  notifyChangeInProfile: 'Change in profile',
  notifyThisBrowser: 'This browser',
  notifyOn: 'On',
  notifyOff: 'Off',
  notifyTurnOn: 'Turn on notifications',
  notifyTurnOff: 'Turn off',
  notifyProbe: 'Send a test notification',
  notifyBrowsers: 'Browsers with notifications',
  notifyNoBrowsers: 'No browser yet.',
  notifyCurrent: 'This browser',
  notifyDevices: 'iPhone and iPad',
  notifyDevicesHint: 'Notifications on iPhone and iPad come through the app; it is connected under “Connections”.',
  notifyToConnections: 'To connections',
  // Since 1.1.3 (U-3): the parts of Server › General an app has, for its line (`areaText` with `parts`). Since 1.2.1
  // `interfaces` and `nexApps` stand under Server › Verbindungen; they stay here only so an app not yet moved still builds.
  generalParts: {
    limits: 'limits',
    features: 'features for every account',
    interfaces: 'interfaces',
    nexApps: 'other nex apps',
    webPush: 'Web Push',
    languages: 'added languages',
  },
  and: ' and ',
  areas: {
    'profile': { title: 'Profile', text: 'Picture, name, email address, language and role of your account.' },
    'security': { title: 'Security', text: 'Password, second factor, passkeys, sign-in providers and where you are signed in.' },
    'appearance': { title: 'Appearance', text: 'Light or dark and how {app} looks for you.' },
    'notifications': { title: 'Notifications', text: 'What reaches you, and which way.' },
    'connections': { title: 'Connections', text: 'Devices, other apps, API keys and AI tools that work with your {thingsDative}.' },
    'general': { title: 'General', text: 'Limits, features for every account and added languages.' },
    'server-connections': { title: 'Connections', text: 'How other nex apps, programs and AI tools connect with {app}.' },
    'sign-in': { title: 'Sign-in', text: 'How everyone signs in: password, public address, second factor and providers.' },
    'mail': { title: 'Mail', text: 'The mail server {app} sends invitations, links and notifications through.' },
    'storage': { title: 'Storage and backups', text: 'The space in use and the backups of the server.' },
    'accounts': { title: 'Accounts', text: 'Who uses {app}, with role, open invitations and the API keys of all accounts.' },
    'log': { title: 'Log', text: 'What the server writes down, to look into problems.' },
    'about': { title: 'About {app}', text: 'Version, licence, where it comes from and whether a newer version is out.' },
    'ai-provider': { title: 'AI provider', text: '' },
  },
}

const FR: NexuiTexts = {
  copy: 'Copier',
  copied: 'Copié',
  remove: 'Retirer',
  removeName: 'Retirer {name}',
  settings: 'Réglages',
  groupAccount: 'Mon compte',
  groupServer: 'Serveur',
  aboutApp: 'À propos de {app}',
  nexWordmark: 'apps nex',
  backToList: 'Réglages',
  themeLabel: 'Clair ou sombre',
  themeLight: 'Clair',
  themeDark: 'Sombre',
  themeSystem: 'Comme le système',
  themeHint: 'S’applique sur tous tes appareils. « Comme le système » suit l’appareil.',
  appearance: 'Apparence',
  aboutVersion: 'Version',
  aboutNewer: 'La version {version} est parue',
  aboutWhatsNew: 'Nouveautés',
  aboutWhatsNewButton: 'Nouveau dans {app} {version}',
  aboutLicence: 'Licence',
  aboutSource: 'Code source',
  aboutReleases: 'Publications',
  aboutReleasesLink: 'Toutes les versions et ce qui a changé',
  aboutProject: 'Page du projet',
  aboutReport: 'Un problème ?',
  aboutReportLink: 'Le signaler sur GitHub',
  updatesTitle: 'Mises à jour',
  updatesText: 'Si une version plus récente de {app} est parue.',
  updatesDaily: 'Vérifier une fois par jour',
  updatesDailyHint: 'Demande à GitHub la dernière publication. Désactivé : seulement quand tu appuies sur le bouton.',
  updatesNow: 'Vérifier maintenant',
  updatesNotYet: 'Pas encore vérifié.',
  updatesOff: 'La vérification quotidienne est désactivée.',
  updatesCurrent: 'C’est la version la plus récente.',
  updatesNone: 'Aucune publication trouvée pour l’instant.',
  updatesToRelease: 'Les nouveautés',
  updatesCheckedAt: 'dernière vérification {when}',
  updatesWhatGoesOut:
    'Seule la question sort : une requête à api.github.com pour la dernière publication de {app}, sans noms, contenus ni réglages. C’est le seul appel que {app} fait de lui-même.',
  builtWith: 'Construit avec',
  whatsNewWhere: 'Où :',
  whatsNewDone: 'Compris',
  whatsNewBanner: '{app} {version} est là.',
  whatsNewShow: 'Quoi de neuf ?',
  whatsNewPutAway: 'Masquer',
  whatsNewSince: 'Nouveau dans {app} depuis ta dernière visite',
  whatsNewAll: 'Quoi de neuf dans {app}',
  whatsNewVersion: 'Version {version}',
  whatsNewEarlier: 'Versions précédentes',
  whatsNewOperator: 'Pour les opérateurs',
  close: 'Fermer',
  // Since 1.5.0 (nexmail issue #26): the X of the search field, and its shortcut (`{key}` Ctrl or ⌘).
  searchClear: 'Effacer la recherche',
  searchCtrl: 'Ctrl',
  searchShortcut: '{key} {letter}',
  symbolLabel: 'Symbole',
  symbolSearch: 'Chercher un symbole, par exemple courses ou chien',
  symbolNone: 'Aucun symbole trouvé.',
  symbolWithout: 'Sans symbole',
  colorLabel: 'Couleur',
  colorNone: 'Sans couleur',
  colorOwn: 'Couleur personnelle {hex}',
  colorPick: 'Choisir une couleur',
  colorCustom: 'Couleur personnelle',
  colorHex: 'Couleur au format #rrggbb',
  colorHexWrong: 'Indique la couleur au format #rrggbb : # et six caractères parmi 0–9 et a–f.',
  symbolColorTitle: 'Symbole et couleur',
  cancel: 'Annuler',
  save: 'Enregistrer',
  symbols: SYMBOL_WORDS_FR,
  // Since 1.1.2 (E65): a moment of today or yesterday (`formatMoment`).
  today: 'aujourd’hui',
  yesterday: 'hier',
  notifyTitle: 'Par quel moyen',
  notifyMail: 'E-mail',
  notifyConfirmed: 'confirmée',
  notifyUnconfirmed: 'non confirmée',
  notifyChangeInProfile: 'Modifier dans le profil',
  notifyThisBrowser: 'Ce navigateur',
  notifyOn: 'Activé',
  notifyOff: 'Désactivé',
  notifyTurnOn: 'Activer les notifications',
  notifyTurnOff: 'Désactiver',
  notifyProbe: 'Envoyer une notification d’essai',
  notifyBrowsers: 'Navigateurs avec notifications',
  notifyNoBrowsers: 'Aucun navigateur pour l’instant.',
  notifyCurrent: 'Ce navigateur',
  notifyDevices: 'iPhone et iPad',
  notifyDevicesHint: 'Les notifications sur iPhone et iPad passent par l’app ; elle se connecte sous « Connexions ».',
  notifyToConnections: 'Vers les connexions',
  // Since 1.1.3 (U-3): the parts of Server › General an app has, for its line (`areaText` with `parts`). Since 1.2.1
  // `interfaces` and `nexApps` stand under Server › Verbindungen; they stay here only so an app not yet moved still builds.
  generalParts: {
    limits: 'limites',
    features: 'fonctions pour tous les comptes',
    interfaces: 'interfaces',
    nexApps: 'autres apps nex',
    webPush: 'Web Push',
    languages: 'langues ajoutées',
  },
  and: ' et ',
  areas: {
    'profile': { title: 'Profil', text: 'Photo, nom, adresse e-mail, langue et rôle de ton compte.' },
    'security': { title: 'Sécurité', text: 'Mot de passe, second facteur, clés d’accès, fournisseurs de connexion et où tu es connecté.' },
    'appearance': { title: 'Apparence', text: 'Clair ou sombre et l’allure de {app} chez toi.' },
    'notifications': { title: 'Notifications', text: 'Ce qui te parvient, et par quel moyen.' },
    'connections': { title: 'Connexions', text: 'Appareils, autres apps, clés API et outils d’IA qui travaillent avec tes {thingsDative}.' },
    'general': { title: 'Général', text: 'Limites, fonctions pour tous les comptes et langues ajoutées.' },
    'server-connections': { title: 'Connexions', text: 'Comment les autres apps nex, les programmes et les outils d’IA se connectent à {app}.' },
    'sign-in': { title: 'Connexion', text: 'Comment tout le monde se connecte : mot de passe, adresse publique, second facteur et fournisseurs.' },
    'mail': { title: 'E-mail', text: 'Le serveur de messagerie par lequel {app} envoie invitations, liens et notifications.' },
    'storage': { title: 'Stockage et sauvegardes', text: 'L’espace occupé et les sauvegardes du serveur.' },
    'accounts': { title: 'Comptes', text: 'Qui utilise {app}, avec son rôle, les invitations ouvertes et les clés API de tous les comptes.' },
    'log': { title: 'Journal', text: 'Ce que le serveur consigne, pour examiner les erreurs.' },
    'about': { title: 'À propos de {app}', text: 'Version, licence, provenance et si une version plus récente est parue.' },
    'ai-provider': { title: 'Fournisseur d’IA', text: '' },
  },
}

const IT: NexuiTexts = {
  copy: 'Copia',
  copied: 'Copiato',
  remove: 'Rimuovi',
  removeName: 'Rimuovi {name}',
  settings: 'Impostazioni',
  groupAccount: 'Il mio account',
  groupServer: 'Server',
  aboutApp: 'Informazioni su {app}',
  nexWordmark: 'app nex',
  backToList: 'Impostazioni',
  themeLabel: 'Chiaro o scuro',
  themeLight: 'Chiaro',
  themeDark: 'Scuro',
  themeSystem: 'Come nel sistema',
  themeHint: 'Vale su tutti i tuoi dispositivi. “Come nel sistema” segue il dispositivo.',
  appearance: 'Aspetto',
  aboutVersion: 'Versione',
  aboutNewer: 'È uscita la versione {version}',
  aboutWhatsNew: 'Novità',
  aboutWhatsNewButton: 'Novità di {app} {version}',
  aboutLicence: 'Licenza',
  aboutSource: 'Codice sorgente',
  aboutReleases: 'Versioni pubblicate',
  aboutReleasesLink: 'Tutte le versioni e cosa è cambiato',
  aboutProject: 'Pagina del progetto',
  aboutReport: 'Hai trovato un problema?',
  aboutReportLink: 'Segnalalo su GitHub',
  updatesTitle: 'Aggiornamenti',
  updatesText: 'Se è uscita una versione più recente di {app}.',
  updatesDaily: 'Controlla una volta al giorno',
  updatesDailyHint: 'Chiede a GitHub la versione più recente. Disattivato: solo quando premi il pulsante.',
  updatesNow: 'Controlla ora',
  updatesNotYet: 'Non ancora controllato.',
  updatesOff: 'Il controllo giornaliero è disattivato.',
  updatesCurrent: 'Questa è la versione più recente.',
  updatesNone: 'Nessuna versione pubblicata trovata.',
  updatesToRelease: 'Le novità',
  updatesCheckedAt: 'ultimo controllo {when}',
  updatesWhatGoesOut:
    'Esce solo la domanda: una richiesta ad api.github.com per la versione più recente di {app}, senza nomi, contenuti o impostazioni. È l\'unica chiamata che {app} fa di sua iniziativa.',
  builtWith: 'Realizzato con',
  whatsNewWhere: 'Dove:',
  whatsNewDone: 'Ho capito',
  whatsNewBanner: 'È disponibile {app} {version}.',
  whatsNewShow: 'Cosa c\'è di nuovo?',
  whatsNewPutAway: 'Nascondi',
  whatsNewSince: 'Novità di {app} dalla tua ultima visita',
  whatsNewAll: 'Novità di {app}',
  whatsNewVersion: 'Versione {version}',
  whatsNewEarlier: 'Versioni precedenti',
  whatsNewOperator: 'Per gli operatori',
  close: 'Chiudi',
  // Since 1.5.0 (nexmail issue #26): the X of the search field, and its shortcut (`{key}` Ctrl or ⌘).
  searchClear: 'Cancella la ricerca',
  searchCtrl: 'Ctrl',
  searchShortcut: '{key} {letter}',
  symbolLabel: 'Simbolo',
  symbolSearch: 'Cerca un simbolo, ad esempio spesa o cane',
  symbolNone: 'Nessun simbolo trovato.',
  symbolWithout: 'Senza simbolo',
  colorLabel: 'Colore',
  colorNone: 'Senza colore',
  colorOwn: 'Colore personalizzato {hex}',
  colorPick: 'Scegli un colore',
  colorCustom: 'Colore personalizzato',
  colorHex: 'Colore nel formato #rrggbb',
  colorHexWrong: 'Inserisci il colore nel formato #rrggbb: # e sei caratteri tra 0–9 e a–f.',
  symbolColorTitle: 'Simbolo e colore',
  cancel: 'Annulla',
  save: 'Salva',
  symbols: SYMBOL_WORDS_IT,
  // Since 1.1.2 (E65): a moment of today or yesterday (`formatMoment`).
  today: 'oggi',
  yesterday: 'ieri',
  notifyTitle: 'Tramite quale canale',
  notifyMail: 'E-mail',
  notifyConfirmed: 'confermato',
  notifyUnconfirmed: 'non confermato',
  notifyChangeInProfile: 'Modifica nel profilo',
  notifyThisBrowser: 'Questo browser',
  notifyOn: 'Attivo',
  notifyOff: 'Disattivato',
  notifyTurnOn: 'Attiva le notifiche',
  notifyTurnOff: 'Disattiva',
  notifyProbe: 'Invia una notifica di prova',
  notifyBrowsers: 'Browser con notifiche',
  notifyNoBrowsers: 'Ancora nessun browser.',
  notifyCurrent: 'Questo browser',
  notifyDevices: 'iPhone e iPad',
  notifyDevicesHint: 'Le notifiche su iPhone e iPad arrivano tramite l\'app, che si collega in “Connessioni”.',
  notifyToConnections: 'Vai alle connessioni',
  // Since 1.1.3 (U-3): the parts of Server › General an app has, for its line (`areaText` with `parts`). Since 1.2.1
  // `interfaces` and `nexApps` stand under Server › Verbindungen; they stay here only so an app not yet moved still builds.
  generalParts: {
    limits: 'limiti',
    features: 'funzionalità disponibili per tutti gli account',
    interfaces: 'interfacce',
    nexApps: 'altre app nex',
    webPush: 'Web Push',
    languages: 'lingue aggiunte',
  },
  and: ' e ',
  areas: {
    'profile': { title: 'Profilo', text: 'Immagine, nome, indirizzo e-mail, lingua e ruolo del tuo account.' },
    'security': { title: 'Sicurezza', text: 'Password, secondo fattore, passkey, provider di accesso e dove hai effettuato l\'accesso.' },
    'appearance': { title: 'Aspetto', text: 'Chiaro o scuro e l\'aspetto di {app} per te.' },
    'notifications': { title: 'Notifiche', text: 'Cosa ti raggiunge e tramite quale canale.' },
    'connections': { title: 'Connessioni', text: 'Dispositivi, altre app, chiavi API e strumenti di IA che lavorano con {thingsDative} del tuo account.' },
    'general': { title: 'Generale', text: 'Limiti, funzionalità disponibili per tutti gli account e lingue aggiunte.' },
    'server-connections': { title: 'Connessioni', text: 'Come altre app nex, programmi e strumenti di IA si collegano a {app}.' },
    'sign-in': { title: 'Accesso', text: 'Come accedono tutti: password, indirizzo pubblico, secondo fattore e provider.' },
    'mail': { title: 'E-mail', text: 'Il server di posta tramite cui {app} invia inviti, link e notifiche.' },
    'storage': { title: 'Archiviazione e backup', text: 'Lo spazio occupato e i backup del server.' },
    'accounts': { title: 'Account', text: 'Chi usa {app}, con il ruolo, gli inviti in sospeso e le chiavi API di tutti gli account.' },
    'log': { title: 'Log', text: 'Cosa registra il server, per indagare sugli errori.' },
    'about': { title: 'Informazioni su {app}', text: 'Versione, licenza, provenienza e se è uscita una versione più recente.' },
    'ai-provider': { title: 'Provider IA', text: '' },
  },
}

export const NEXUI_TEXTS: Record<KitLanguageCode, NexuiTexts> = { de: DE, en: EN, fr: FR, it: IT }

const Chosen = createContext<KitLanguageCode | null>(null)

/** Sets the kit's language for everything below it ("de", "en", "fr", since 1.8.0 "it"; any other: English). */
export function NexuiLanguage({ language, children }: { language: string; children: ReactNode }) {
  return createElement(Chosen.Provider, { value: kitLanguageOf(language) }, children)
}

/** "de-CH" -> "de"; a language the kit has no words for -> "en". Italian is English here: `languageOf` keeps the three
 * languages of before 1.8.0, so a module whose tables know only those still finds its words (see `kitLanguageOf`). */
export function languageOf(language: string | null | undefined): NexuiLanguageCode {
  const base = (language ?? '').toLowerCase().split(/[-_]/)[0]
  return base === 'de' || base === 'fr' ? base : 'en'
}

/** Since 1.8.0: as `languageOf`, with Italian. For the kit itself and for a module that has Italian words. */
export function kitLanguageOf(language: string | null | undefined): KitLanguageCode {
  const base = (language ?? '').toLowerCase().split(/[-_]/)[0]
  return base === 'de' || base === 'fr' || base === 'it' ? base : 'en'
}

/** Since 1.8.0: the language that counts here (`NexuiLanguage`, else the page's), Italian included. */
export function useKitLanguage(): KitLanguageCode {
  const chosen = useContext(Chosen)
  const page = typeof document === 'undefined' ? null : document.documentElement.lang
  return chosen ?? kitLanguageOf(page)
}

/** The kit's language that counts here: the one `NexuiLanguage` sets, else the page's (since 1.4.0; before, modules
 * found it by comparing `useNexuiTexts()` with the tables, which the operator's own words would break). One of the
 * three languages of before 1.8.0, Italian as English, for a module without Italian; one with it takes
 * `useKitLanguage`. */
export function useNexuiLanguage(): NexuiLanguageCode {
  const language = useKitLanguage()
  return language === 'it' ? 'en' : language
}

/** The kit's words in the language that counts here (since 1.4.0 with the operator's own words over them, see
 * `ownTexts`). */
export function useNexuiTexts(): NexuiTexts {
  return ownTexts('ui', NEXUI_TEXTS[useKitLanguage()])
}

/* --- The operator's own words for the modules (since 1.4.0, with sprachen 1.1.0) ------------------------------- *
 * A language the operator added (or a file over a built-in one) carries the words of the modules under `_module`,
 * one group per module (`ui`, `geraete`, `log` …). The app hands that group to `setOwnModuleTexts` when the language
 * becomes the page's, and every module takes its words through `ownTexts`: its own table of the nearest language
 * (de, en, fr), with the operator's words over it. Before, a module only knew its three tables, and an added language
 * showed its cards in English whatever the file said (nexmail Issue #24, 30.11.2026). */

let own: { language: string; texts: Record<string, unknown> } | null = null
const mergedCache = new WeakMap<object, { over: unknown; merged: unknown }>()

/** The `_module` group of the language that now counts, or null to go back to the modules' own tables. */
export function setOwnModuleTexts(language: string | null, texts: Record<string, unknown> | null | undefined): void {
  own = language && texts && typeof texts === 'object' ? { language, texts } : null
}

function overlay(base: unknown, over: unknown): unknown {
  if (typeof base === 'string') return typeof over === 'string' && over.trim() ? over : base
  if (!base || typeof base !== 'object' || Array.isArray(base)) return base
  if (!over || typeof over !== 'object' || Array.isArray(over)) return base
  // Only the keys the module has: a file cannot add words a card never reads, nor change their kind.
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(base as Record<string, unknown>)) {
    out[key] = overlay(value, (over as Record<string, unknown>)[key])
  }
  return out
}

/** A module's words (`base`, its table of the nearest language) with the operator's own words for `namespace` over
 * them. `language`: when the module was given a language of its own (a card shown in another language than the
 * page), the operator's words count only if they are for that language. The same object comes back for the same
 * words, so a module may still compare tables. */
export function ownTexts<T>(namespace: string, base: T, language?: string | null): T {
  if (!own || (language && language !== own.language)) return base
  const over = own.texts[namespace]
  if (!over || typeof over !== 'object' || typeof base !== 'object' || base === null) return base
  const known = mergedCache.get(base as object)
  if (known && known.over === over) return known.merged as T
  const merged = overlay(base, over) as T
  mergedCache.set(base as object, { over, merged })
  return merged
}

/** Fills `{name}` and the like in one of the kit's sentences. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole))
}

/** The slugs of the areas every app shares (`/settings/<slug>`). */
export type SharedAreaSlug = keyof NexuiTexts['areas']

/** Title and line of a shared area, filled with the app's name and word for its things; null for an app's own area. */
/** Since 1.1.3 (U-3): the cards of Server › General an app may have, in their order. */
export type GeneralPart = keyof NexuiTexts['generalParts']

export function areaText(
  texts: NexuiTexts,
  slug: string,
  values: { app: string; things?: string; thingsDative?: string; parts?: readonly GeneralPart[] },
): { title: string; text: string } | null {
  const area = (texts.areas as Record<string, { title: string; text: string } | undefined>)[slug]
  if (!area) return null
  if (slug === 'general' && values.parts && values.parts.length > 0) {
    // U-3: the line names only the cards the app has, in their order ("Schnittstellen und eigene Sprachen.").
    const said = values.parts.map((part) => texts.generalParts[part])
    const joined = said.length === 1 ? said[0]! : `${said.slice(0, -1).join(', ')}${texts.and}${said.at(-1)}`
    return { title: area.title, text: `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.` }
  }
  // Since E34 two forms: `things` ("Deine Kalender") and `thingsDative` ("mit deinen Kalendern"); without the second
  // the first stands in.
  const filled = { app: values.app, things: values.things ?? '', thingsDative: values.thingsDative ?? values.things ?? '' }
  return { title: fill(area.title, filled), text: fill(area.text, filled) }
}
