/**
 * The ways of the shared module teilen for a vault (since 1.15.0): nexpaper's client in the form the module's dialog asks
 * for, and leaving a vault on the module's route (`DELETE /api/sharing/vault/<id>/people/<own id>`, 204).
 */
import { api } from '../api/client'
import type { ShareRequest } from '../vendor/nexteilen/teilen'

/** nexpaper's client in the form the module asks for (its `ApiError` carries the module's code). */
export const shareRequest: ShareRequest = (path, init) => api(path, { method: init?.method, query: init?.query, body: init?.body })

/** The asking person leaves a vault (refused as the server says: the owner, the last manager, the only person). */
export function leaveVault(vaultId: number, me: number): Promise<void> {
  return api<void>(`/api/sharing/vault/${vaultId}/people/${me}`, { method: 'DELETE' })
}
