/**
 * Since 0.2.0 (K27): the card "Preise je Modell" (BookOpen), in an app that keeps prices (`AppConfig.prices`); the app
 * puts it where it shows its costs (nexnews: Server › Kosten und Budget), never into the tiles of "KI-Dienst". Every model a task takes now with a field for read and one for written tokens, in US dollars
 * per million tokens, point or comma; from the works the app's price, "Wie ab Werk" takes the operator's away. A model
 * without a price is told; with `strict` (nexnews) also that no task goes out with it. In the own network everything
 * costs 0 and there is nothing to type. The operator view says `prices` where the app has them.
 * Copied unchanged into frontend/src/vendor/nexki/ by bauplaene/ki/tools/sync.py; changed only there.
 */
import { useCallback, useEffect, useState } from 'react'

import { Badge, Button, Buttons, Card, Field, Notice } from '../nexui'
import { KI_SERVER_BASE, fillKi, refusalText, useKiTexts, type AiPrice, type AiPricesView, type AiRequest } from './ki'

export type AiPricesCardProps = {
  request: AiRequest
  app: string
  base?: string
  language?: string
  /** The app sends no task with a model without a price (nexnews, EC-12): the notice says so. */
  strict?: boolean
  /** Changes to load the card again (when the app shows it beside something that changes the models). */
  reload?: number
}

type Typed = Record<string, { input: string; output: string }>

function written(value: number | null, code: string): string {
  return value === null ? '' : value.toLocaleString(code, { maximumFractionDigits: 6, useGrouping: false })
}

export function AiPricesCard({ request, app, base = KI_SERVER_BASE, language, strict = false, reload = 0 }: AiPricesCardProps) {
  const { texts, code } = useKiTexts(language)
  const [view, setView] = useState<AiPricesView | null>(null)
  const [typed, setTyped] = useState<Typed>({})
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)

  const show = useCallback(
    (found: AiPricesView) => {
      setView(found)
      setTyped(Object.fromEntries(found.models.map((row) => [row.model, { input: written(row.input, code), output: written(row.output, code) }])))
    },
    [code],
  )

  useEffect(() => {
    request<AiPricesView>(`${base}/prices`).then(show, (failure: unknown) => setProblem(refusalText(texts, failure, app)))
  }, [request, base, show, texts, app, reload])

  const put = async (model: string, price: { input: string; output: string } | null) => {
    setBusy(true)
    setProblem(undefined)
    try {
      show(await request<AiPricesView>(`${base}/prices`, { method: 'PUT', body: { prices: { [model]: price } } }))
    } catch (failure) {
      setProblem(refusalText(texts, failure, app))
    } finally {
      setBusy(false)
    }
  }

  const missing = view && !view.local ? view.models.filter((row) => row.missing) : []
  const row = (price: AiPrice) => {
    const mine = typed[price.model] ?? { input: '', output: '' }
    const set = (part: 'input' | 'output', value: string) => setTyped({ ...typed, [price.model]: { ...mine, [part]: value } })
    const slug = price.model.replace(/[^A-Za-z0-9]+/g, '-')
    return (
      <div key={price.model} className="flex flex-col gap-3 border-0 border-t border-solid border-[var(--nexui-border)] pt-4 first:border-t-0 first:pt-0" data-testid={`ki-prices-row-${slug}`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm">{price.model}</span>
          {price.missing ? <Badge tone="off">{texts.prices.none}</Badge> : <Badge tone={price.own ? 'on' : 'off'}>{price.own ? texts.prices.own : texts.prices.works}</Badge>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={texts.prices.input} inputMode="decimal" value={mine.input} onChange={(event) => set('input', event.target.value)} mono data-testid={`ki-prices-${slug}-input`} />
          <Field label={texts.prices.output} inputMode="decimal" value={mine.output} onChange={(event) => set('output', event.target.value)} mono data-testid={`ki-prices-${slug}-output`} />
        </div>
        <Buttons>
          <Button kind="secondary" icon="Check" busy={busy} onClick={() => void put(price.model, mine)} testId={`ki-prices-${slug}-save`}>
            {texts.prices.save}
          </Button>
          {price.own && (
            <Button kind="secondary" icon="RotateCcw" busy={busy} onClick={() => void put(price.model, null)} testId={`ki-prices-${slug}-reset`}>
              {price.works ? texts.prices.reset : texts.prices.remove}
            </Button>
          )}
        </Buttons>
      </div>
    )
  }

  return (
    <Card id="ai-prices" icon="BookOpen" title={texts.prices.title} subtitle={texts.prices.text} testId="ki-card-prices">
      <div className="flex flex-col gap-4">
        {problem && (
          <Notice tone="danger" testId="ki-prices-problem">
            {problem}
          </Notice>
        )}
        {missing.map((price) => (
          <Notice key={`missing-${price.model}`} tone="warn" testId="ki-prices-missing">
            {fillKi(texts.prices.missing, { model: price.model })}
            {strict ? ` ${texts.prices.missingStrict}` : ''}
          </Notice>
        ))}
        {view?.local && <p className="m-0 text-sm text-[var(--nexui-text-muted)]" data-testid="ki-prices-local">{texts.prices.local}</p>}
        {view && !view.local && view.models.length === 0 && <p className="m-0 text-sm text-[var(--nexui-text-muted)]">{texts.prices.empty}</p>}
        {view && !view.local && view.models.map(row)}
      </div>
    </Card>
  )
}
