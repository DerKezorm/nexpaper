// Vorlage nexoidc 1.2.0
/**
 * Sign-in through an OpenID Connect provider, end to end.
 *
 * The provider is the stand-in of e2e/fake-provider.mjs (an OpenID Connect provider over http on its own port with a
 * key made at its start, sending the browser straight back with a code for whoever POST /oidc/next named). Never a real
 * provider, never the network. The page is the operator `tester` of the global set-up.
 */
import { expect, request, test, type Page, type Request } from '@playwright/test'

const TAB = { 'X-Nexpaper-Client': 'tab-e2e-oidc00' }
const PROVIDER = process.env.E2E_PROVIDER ?? 'http://127.0.0.1:18567'
const ISSUER = `${PROVIDER}/oidc`
/** The second provider, to which an account moves (35). */
const OTHER_ISSUER = `${process.env.E2E_OTHER_PROVIDER ?? 'http://127.0.0.1:18568'}/oidc`
/** nexpaper over plain http under a name that is not localhost. */
const HOME = process.env.E2E_HOME_NETWORK ?? 'http://nexpaper.test:18566'
const PASSWORD = 'e2e provider test password'
/** The card's button: "Use it and set up" while the app has no public address of its own, else "Set up". */
const SET_UP = /^(Set up|Use it and set up)$/
const SIGN_IN = '/einstellungen?tab=signin'

type Entry = { id: number; slug: string; label: string }

async function entries(page: Page): Promise<Entry[]> {
  return (await (await page.request.get('/api/v1/oidc/admin/providers')).json()) as Entry[]
}

async function removeEntry(page: Page, slug: string): Promise<void> {
  for (const entry of await entries(page)) {
    if (entry.slug === slug) await page.request.delete(`/api/v1/oidc/admin/providers/${entry.id}`, { headers: TAB })
  }
}

function collectProblems(page: Page): string[] {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !/status of 4(01|04|09|22)/.test(message.text())) problems.push(message.text())
  })
  page.on('pageerror', (error) => problems.push(error.message))
  return problems
}

async function next(person: Record<string, string>, issuer = ISSUER): Promise<void> {
  await fetch(`${issuer}/next`, { method: 'POST', body: JSON.stringify(person) })
}

test('33: sign-in through the provider button ends in a session', async ({ page, browser, baseURL }) => {
  await removeEntry(page, 'standin33')
  const made = await page.request.post('/api/v1/oidc/admin/providers', {
    data: { label: 'Stand-in 33', slug: 'standin33', issuer: ISSUER, client_id: 'e2e-client', client_secret: `e2e-${Date.now()}` },
    headers: TAB,
  })
  expect(made.ok(), await made.text()).toBe(true)
  // An account of its own (by invitation, with a password), linked to the stand-in's person on its account page.
  const invite = await page.request.post('/api/v1/invites', { data: { days: 1 }, headers: TAB })
  expect(invite.ok(), await invite.text()).toBe(true)
  const token = new URL((await invite.json()).link).pathname.split('/').pop()!
  const outside = await request.newContext({ baseURL })
  const joined = await outside.post(`/api/v1/invite/${token}`, { data: { name: 'ossie', password: PASSWORD }, headers: TAB })
  expect(joined.ok(), await joined.text()).toBe(true)
  await outside.dispose()
  await next({ sub: 'ossie-33', preferred_username: 'someone-else', email: 'ossie@example.com' })
  const own = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const ossie = await own.newPage()
  await ossie.goto('/login')
  await ossie.getByLabel('Username or email').fill('ossie')
  await ossie.getByLabel('Password').fill(PASSWORD)
  await ossie.getByRole('button', { name: 'Sign in', exact: true }).click()
  await ossie.waitForURL((url) => !url.pathname.startsWith('/login'))
  await ossie.goto('/konto?tab=security')
  const row = ossie.getByTestId('my-providers').locator('li').filter({ hasText: 'Stand-in 33' })
  await expect(row).toContainText('Not linked')
  // "Link: Stand-in 33" in the row, then the own password in the kit's window and its button "Link".
  await row.getByRole('button', { name: 'Link: Stand-in 33' }).click()
  const asking = ossie.getByRole('dialog')
  await asking.getByLabel('Password').fill(PASSWORD)
  await asking.getByRole('button', { name: 'Link', exact: true }).click()
  // The server's answer names the page of before; the app leads it on to Security, the answer kept.
  await expect(ossie).toHaveURL(/\/settings\/security\?linked=standin33/)
  // The provider by the name on its button, not by the short name in the address.
  await expect(ossie.getByText('Your account is linked to Stand-in 33 now.')).toBeVisible()
  const linked = ossie.getByTestId('my-providers').locator('li').filter({ hasText: 'Stand-in 33' })
  await expect(linked).toContainText('Linked')
  // The address the provider knows is offered, not taken.
  await expect(linked).toContainText('Stand-in 33 knows you as ossie@example.com.')
  await own.close()

  // A browser without a session: the button on the sign-in page, and in.
  const fresh = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const visitor = await fresh.newPage()
  const problems = collectProblems(visitor)
  await visitor.goto('/login')
  await visitor.getByRole('button', { name: 'Sign in with Stand-in 33' }).click()
  await visitor.waitForURL((url) => !url.pathname.startsWith('/login') && !url.pathname.startsWith('/api/'))
  await expect(visitor).not.toHaveURL(/error=/)
  expect((await (await visitor.request.get('/api/v1/auth/me')).json()).name).toBe('ossie')
  expect(problems).toEqual([])
  await fresh.close()
  // A stranger at the provider with ossie's address comes in with nothing: the sign-in page says why, in words.
  await next({ sub: 'stranger-33', email: 'ossie@example.com' })
  const strange = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const stranger = await strange.newPage()
  await stranger.goto('/login')
  await stranger.getByRole('button', { name: 'Sign in with Stand-in 33' }).click()
  await expect(stranger).toHaveURL(/\/login\?error=oidc_no_account/)
  await expect(stranger.getByText('There is no account for you here. Ask for an invitation')).toBeVisible()
  await strange.close()
  await removeEntry(page, 'standin33')
})

test('34: add, edit and remove a provider; the authentik card lists its steps', async ({ page }) => {
  const problems = collectProblems(page)
  await removeEntry(page, 'stand-in')
  await page.goto(SIGN_IN)
  // The address of before leads to the area of the settings (plan "Einstellungen"); its title (h1, the kit's frame)
  // and the card "Sign-in" (h2, konten's SignInPage) are one each.
  await expect(page).toHaveURL(/\/settings\/sign-in$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Sign-in', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Sign-in', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Sign-in', exact: true })).toHaveCount(2)
  await expect(page.getByRole('heading', { name: 'Sign-in providers' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'authentik in one step' })).toBeVisible()
  await page.getByRole('button', { name: 'Add a provider' }).click()
  const form = page.getByTestId('provider-form')
  await form.getByLabel('Name on the button').fill('Stand-in')
  // The short name follows the name until it is typed itself; the redirect address follows the short name.
  await expect(form.getByLabel('Short name')).toHaveValue('stand-in')
  await expect(form.getByRole('textbox', { name: 'Redirect address for the provider' })).toHaveValue(/\/api\/v1\/oidc\/stand-in\/callback$/)
  // An issuer that does not answer as one is refused at its field, and nothing is stored.
  await form.getByLabel('Issuer').fill(`${PROVIDER}/nothing-here`)
  await form.getByLabel('Client ID').fill('e2e-client')
  await form.getByLabel('Client secret').fill(`e2e-${Date.now()}`)
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByRole('alert')).toBeVisible()
  expect((await entries(page)).some((entry) => entry.slug === 'stand-in')).toBe(false)
  await form.getByLabel('Issuer').fill(ISSUER)
  await form.getByRole('button', { name: 'Save' }).click()
  const list = page.getByTestId('provider-list')
  const row = list.locator('li').filter({ hasText: 'Stand-in' })
  await expect(row).toContainText(ISSUER)
  await expect(row).toContainText('on')
  await row.getByRole('button', { name: 'Edit: Stand-in' }).click()
  await expect(form.getByText('Short name: stand-in')).toBeVisible()
  await form.getByLabel('Name on the button').fill('Stand-in 2')
  await form.getByRole('checkbox', { name: 'The provider checks the second factor itself' }).click()
  await form.getByRole('button', { name: 'Save' }).click()
  const renamed = list.locator('li').filter({ hasText: 'Stand-in 2' })
  await expect(renamed).toBeVisible()
  // The sign-in page has its button now.
  const signIn = await (await page.request.get('/api/v1/auth/methods')).json()
  expect(signIn.providers).toContainEqual({ slug: 'stand-in', label: 'Stand-in 2' })
  await renamed.getByRole('button', { name: 'Remove: Stand-in 2' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(/account(s)? lose(s)? the link/)
  await dialog.getByRole('button', { name: 'Remove' }).click()
  await expect(list.locator('li').filter({ hasText: 'Stand-in 2' })).toHaveCount(0)
  // The authentik card: an address nobody answers at gives the step list with the first step failed, in words.
  const card = page.locator('#sign-in-authentik')
  await card.getByLabel('Address of authentik').fill('http://127.0.0.1:9')
  await card.getByLabel('API token').fill(`e2e-${Date.now()}`)
  await card.getByRole('button', { name: SET_UP }).click()
  const steps = page.getByTestId('authentik-steps')
  await expect(steps).toContainText('Connection to authentik')
  await expect(steps).toContainText('authentik cannot be reached at this address')
  expect(problems).toEqual([])
})

async function addEntry(page: Page, label: string, slug: string, issuer = ISSUER, more: object = {}): Promise<void> {
  await removeEntry(page, slug)
  const made = await page.request.post('/api/v1/oidc/admin/providers', {
    data: { label, slug, issuer, client_id: 'e2e-client', client_secret: `e2e-${Date.now()}`, ...more },
    headers: TAB,
  })
  expect(made.ok(), await made.text()).toBe(true)
}

/** The public address decides where a provider leads back to; 34 leaves the one of the test browser. */
async function liveAtHome(page: Page): Promise<void> {
  const saved = await page.request.post('/api/v1/oidc/authentik/address', { data: { public_url: HOME, confirm: true }, headers: TAB })
  expect(saved.ok(), await saved.text()).toBe(true)
}

/** Every page the browser goes to from here on, the steps of a redirect too. */
function visits(page: Page): Request[] {
  const seen: Request[] = []
  page.on('request', (sent) => {
    if (sent.isNavigationRequest()) seen.push(sent)
  })
  return seen
}

const where = (sent: Request) => new URL(sent.url()).origin + new URL(sent.url()).pathname
const inside = (url: URL) => url.origin === HOME && !url.pathname.startsWith('/login') && !url.pathname.startsWith('/api/')
const NOBODY = { baseURL: HOME, storageState: { cookies: [], origins: [] } }

test('35: an account without a password moves from one provider to another', async ({ page, browser }) => {
  // The whole way under a name of the home network over plain http: the provider is another site there, so the session
  // comes along only because its cookie is `SameSite=lax`.
  await liveAtHome(page)
  await addEntry(page, 'Old', 'old', ISSUER, { auto_create: true })
  await addEntry(page, 'New', 'new', OTHER_ISSUER)
  await next({ sub: 'anna-old', preferred_username: 'anna' })
  await next({ sub: 'anna-new', preferred_username: 'anna' }, OTHER_ISSUER)
  const own = await browser.newContext(NOBODY)
  const anna = await own.newPage()
  const problems = collectProblems(anna)
  await anna.goto('/login')
  await anna.getByRole('button', { name: 'Sign in with Old' }).click()
  await anna.waitForURL(inside)

  await anna.goto('/settings/security')
  const box = anna.getByTestId('my-providers')
  const old = box.getByRole('listitem').filter({ hasText: 'Old' })
  const fresh = box.getByRole('listitem').filter({ has: anna.getByText('New', { exact: true }) })
  await expect(box).toContainText('This account has no password')
  await expect(old).toContainText('This account signs in through Old only.')
  await expect(old.getByRole('button')).toHaveCount(0)
  await fresh.getByRole('button', { name: 'Link: New' }).click()
  const asking = anna.getByRole('dialog')
  await expect(asking).toContainText('Old')
  await expect(asking.locator('input')).toHaveCount(0)
  const seen = visits(anna)
  await asking.getByRole('button', { name: 'Link', exact: true }).click()
  await expect(anna.getByText('Your account is linked to New now.')).toBeVisible()
  expect(seen.map(where)).toEqual([
    `${ISSUER}/auth`,
    `${HOME}/api/v1/oidc/old/callback`,
    `${OTHER_ISSUER}/auth`,
    `${HOME}/api/v1/oidc/new/callback`,
    `${HOME}/settings/security`,
  ])

  // Out of the old one, which is asked first; the new one is the last way in now and stays.
  await old.getByRole('button', { name: 'Unlink: Old' }).click()
  await expect(asking).toContainText('with another provider you are linked to')
  await asking.getByRole('button', { name: 'Unlink', exact: true }).click()
  await expect(old).toContainText('Not linked')
  await expect(fresh).toContainText('This account signs in through New only.')
  await expect(fresh.getByRole('button')).toHaveCount(0)
  expect(problems).toEqual([])
  await own.close()

  const again = await browser.newContext(NOBODY)
  const visitor = await again.newPage()
  await visitor.goto('/login')
  await visitor.getByRole('button', { name: 'Sign in with New' }).click()
  await visitor.waitForURL(inside)
  expect(await visitor.evaluate(async () => (await (await fetch('/api/v1/auth/me')).json()).name)).toBe('anna')
  await again.close()
  await removeEntry(page, 'old')
  await removeEntry(page, 'new')
})

test('36: linking with the password works over plain http under a name of the home network', async ({ page, browser, baseURL }) => {
  // There a browser sends no `Sec-Fetch-Site`, so nothing may hang on it.
  await liveAtHome(page)
  await addEntry(page, 'Home', 'home')
  const invite = await page.request.post('/api/v1/invites', { data: { days: 1 }, headers: TAB })
  const token = new URL((await invite.json()).link).pathname.split('/').pop()!
  // Playwright's own requests do not know the name of the home network, only the browser does.
  const outside = await request.newContext({ baseURL })
  const joined = await outside.post(`/api/v1/invite/${token}`, { data: { name: 'homer', password: PASSWORD }, headers: TAB })
  expect(joined.ok(), await joined.text()).toBe(true)
  await outside.dispose()
  const own = await browser.newContext(NOBODY)
  await next({ sub: 'homer-36', preferred_username: 'someone' })
  const homer = await own.newPage()
  await homer.goto('/login')
  await homer.getByLabel('Username or email').fill('homer')
  await homer.getByLabel('Password').fill(PASSWORD)
  await homer.getByRole('button', { name: 'Sign in', exact: true }).click()
  await homer.waitForURL(inside)
  await homer.goto('/settings/security')
  await homer.getByRole('button', { name: 'Link: Home' }).click()
  await homer.getByRole('dialog').getByLabel('Password').fill(PASSWORD)
  const seen = visits(homer)
  await homer.getByRole('dialog').getByRole('button', { name: 'Link', exact: true }).click()
  await expect(homer.getByText('Your account is linked to Home now.')).toBeVisible()
  const back = seen.filter((sent) => where(sent) === `${HOME}/api/v1/oidc/home/callback`)
  const heads = await Promise.all(back.map((sent) => sent.allHeaders()))
  // Once, without that header and with the session: else this case would not check what it is for.
  expect(heads.map((head) => [head.host, head['sec-fetch-site'], /nexpaper_session/.test(head.cookie ?? '')])).toEqual([
    [new URL(HOME).host, undefined, true],
  ])
  await own.close()
  await removeEntry(page, 'home')
})

test('37: on a phone the name of a provider stands whole next to its badge and button', async ({ page }) => {
  // Up to kit 1.8.0 the name had what badge and button left: "Pocket ID" became "P… ID".
  const names = ['Pocket ID', 'The sign-in of the Example family at home']
  for (const [index, label] of names.entries()) await addEntry(page, label, `narrow${index}`)
  const box = page.getByTestId('my-providers')
  for (const width of [1440, 420, 360]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/settings/security')
    for (const label of names) {
      const row = box.getByRole('listitem').filter({ hasText: label })
      await expect(row.getByRole('button')).toBeVisible()
      const name = await row.getByText(label, { exact: true }).evaluate((element) => {
        const text = document.createRange()
        text.selectNodeContents(element)
        return { lines: text.getClientRects().length, tooWide: element.scrollWidth - element.clientWidth }
      })
      expect(name.tooWide, `${label} at ${width}`).toBe(0)
      if (label === 'Pocket ID') expect(name.lines, `${label} at ${width}`).toBe(1)
      const edge = await row.boundingBox()
      const button = await row.getByRole('button').boundingBox()
      expect(Math.abs(edge!.x + edge!.width - (button!.x + button!.width)), `${label} at ${width}`).toBeLessThan(1)
    }
  }
  for (const index of names.keys()) await removeEntry(page, `narrow${index}`)
})
