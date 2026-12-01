/**
 * Sharing a vault (since 1.15.0): the dialog "Share" of the shared module teilen (`vendor/nexteilen`), the same in every
 * nex app, on its routes under `/api/sharing` with nexpaper's client. Every account of the server as a picture with its
 * name, the levels "Lesen", "Bearbeiten", "Verwalten", "Hat Zugriff" with the owner of a personal vault on top; new
 * people come from the operator (plan "Teilen – Modul", decision 6). Only who manages a vault shares it; the last of
 * them stays while others are in a shared vault, and its only person stays too (the server says why).
 *
 * Documents are still shared one by one in their own dialog beside their links (`ShareDialog.tsx`): the managers of a
 * vault share its documents without a share of their own, which the module does not know (plan T15).
 */
import { useTranslation } from 'react-i18next'

import { shareRequest } from '../lib/vaultSharing'
import { ShareDialog } from '../vendor/nexteilen/ShareDialog'
import { NexuiLanguage } from '../vendor/nexui'

export function VaultShareDialog({ vaultId, name, onClose, onChange, onLeave }: { vaultId: number; name: string; onClose: () => void; onChange: () => void; onLeave: () => void }) {
  const { i18n } = useTranslation()
  return (
    <NexuiLanguage language={i18n.language}>
      <ShareDialog kind="vault" id={vaultId} name={name} request={shareRequest} accountsHref="/settings/accounts" language={i18n.language} onChange={onChange} onLeave={onLeave} onClose={onClose} />
    </NexuiLanguage>
  )
}
