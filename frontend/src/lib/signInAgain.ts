/**
 * An account without a password confirms a change with a fresh sign-in at its provider. Where the server refuses for
 * want of one (`sign_in_again`) it names the providers of the account: each with its way there and back to this page.
 */
import { providerStart } from '../api/client'
import type { FreshSignIn } from '../vendor/nexkonten/SecurityBoxes'

/** This page, to come back to; without what an earlier way back from a provider left in its address. */
function here(): string {
  const { pathname, search } = window.location
  const query = new URLSearchParams(search)
  query.delete('linked')
  query.delete('error')
  const rest = query.toString()
  return rest ? `${pathname}?${rest}` : pathname
}

/** The ways to a fresh sign-in a refusal names; nothing for every other refusal. */
export function signInAgain(error: unknown, t: (key: string, values?: Record<string, unknown>) => string): FreshSignIn[] {
  const { code, values } = (error ?? {}) as { code?: unknown; values?: { providers?: unknown } }
  if (code !== 'sign_in_again' || !Array.isArray(values?.providers)) return []
  return (values.providers as { slug: string; label: string }[]).map(({ slug, label }) => ({
    key: slug,
    label: t('oidc.login.button', { name: label }),
    go: () => window.location.assign(providerStart(slug, { next: here(), fresh: true })),
  }))
}
