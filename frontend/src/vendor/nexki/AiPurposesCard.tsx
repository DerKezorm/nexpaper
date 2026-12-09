/**
 * Since 0.2.0 (K26): the card "Modell je Aufgabe" (SlidersHorizontal) under Server › KI-Anbieter, after "KI-Dienst",
 * in an app that lists purposes (`AppConfig.purposes`). One choice per purpose: "Voreinstellung (model)" or a model of
 * the service ("Modelle laden" on the stored service); without a list a field to type the name. A choice is saved at
 * once and counts for tasks from then on. Since 0.2.0 (K42) the models of a complete service are asked by themselves
 * when the card opens; "Modelle laden" stays for a service that is not complete yet, and when that asking failed (it
 * fails quietly, but for a service without a list, whose names are typed). A chosen model the service no longer offers is told in a fixed sentence; the
 * purpose then goes with the default. `AiProviderArea` shows it by itself when the operator view says `purposes`.
 * Copied unchanged into frontend/src/vendor/nexki/ by bauplaene/ki/tools/sync.py; changed only there.
 */
import { useEffect, useState } from 'react'

import { Button, Card, Field, Notice, SelectField } from '../nexui'
import { KI_SERVER_BASE, fillKi, refusalOf, refusalText, useKiTexts, type AiModel, type AiPurpose, type AiPurposesView, type AiRequest } from './ki'

export type AiPurposesCardProps = {
  request: AiRequest
  app: string
  base?: string
  language?: string
  /** The app's sentence under the title (nexnews: which purpose wants which kind of model); else the module's. */
  text?: string
  /** After a choice was saved (the card "Preise je Modell" shows other models then). */
  onChange?: () => void
}

/** The value of the choice "Voreinstellung". */
const DEFAULT = ''

export function AiPurposesCard({ request, app, base = KI_SERVER_BASE, language, text, onChange }: AiPurposesCardProps) {
  const { texts, code } = useKiTexts(language)
  const [view, setView] = useState<AiPurposesView | null>(null)
  const [models, setModels] = useState<AiModel[] | null>(null)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    request<AiPurposesView>(`${base}/purposes`).then(
      (found) => {
        setView(found)
        if (!found.complete) return
        // K42: a complete service shows its models at once, without "Modelle laden".
        setBusy(true)
        request<AiModel[]>(`${base}/models`, { method: 'POST', body: {} })
          .then(setModels, (failure: unknown) => {
            // A service without a list: the names are typed, and the card says why. Any other failure of this
            // asking by itself stays quiet: "Modelle laden" stays and tells it when pressed.
            if (refusalOf(failure).code !== 'ai_no_list') return
            setModels([])
            setProblem(refusalText(texts, failure, app))
          })
          .finally(() => setBusy(false))
      },
      (failure: unknown) => setProblem(refusalText(texts, failure, app)),
    )
  }, [request, base, texts, app])

  const load = async () => {
    setBusy(true)
    setProblem(undefined)
    try {
      setModels(await request<AiModel[]>(`${base}/models`, { method: 'POST', body: {} }))
    } catch (failure) {
      setModels([])
      setProblem(refusalText(texts, failure, app))
    } finally {
      setBusy(false)
    }
  }

  const choose = async (purpose: string, model: string) => {
    setBusy(true)
    setProblem(undefined)
    try {
      setView(await request<AiPurposesView>(`${base}/purposes`, { method: 'PUT', body: { models: { [purpose]: model || null } } }))
      onChange?.()
    } catch (failure) {
      setProblem(refusalText(texts, failure, app))
    } finally {
      setBusy(false)
    }
  }

  const wordOf = (purpose: AiPurpose) => purpose.words[code] ?? purpose.words.en ?? purpose.id
  const defaultLabel = (purpose: AiPurpose) => (purpose.default ? fillKi(texts.purposes.byDefault, { model: purpose.default }) : texts.purposes.byDefaultNone)

  return (
    <Card id="ai-purposes" icon="SlidersHorizontal" title={texts.purposes.title} subtitle={text ?? texts.purposes.text} testId="ki-card-purposes">
      <div className="flex flex-col gap-4">
        {problem && (
          <Notice tone="danger" testId="ki-purposes-problem">
            {problem}
          </Notice>
        )}
        {view?.purposes.map((purpose) =>
          purpose.gone ? (
            <Notice key={`gone-${purpose.id}`} tone="warn" testId={`ki-purposes-gone-${purpose.id}`}>
              {fillKi(texts.purposes.gone, { model: purpose.gone, purpose: wordOf(purpose) })}
            </Notice>
          ) : null,
        )}
        {view?.purposes.map((purpose) => {
          const listed = models !== null && models.length > 0
          const offered = listed ? models.map((one) => ({ value: one.id, label: one.name || one.id })) : []
          if (listed && purpose.chosen && !offered.some((one) => one.value === purpose.chosen)) offered.unshift({ value: purpose.chosen, label: purpose.chosen })
          if (!listed && models !== null) {
            const value = typed[purpose.id] ?? purpose.chosen
            return (
              <Field
                key={purpose.id}
                label={wordOf(purpose)}
                hints={[defaultLabel(purpose)]}
                value={value}
                placeholder={purpose.default}
                onChange={(event) => setTyped({ ...typed, [purpose.id]: event.target.value })}
                mono
                data-testid={`ki-purposes-${purpose.id}`}
                action={
                  <Button kind="secondary" icon="Check" busy={busy} onClick={() => void choose(purpose.id, value.trim())} testId={`ki-purposes-${purpose.id}-save`}>
                    {texts.purposes.save}
                  </Button>
                }
              />
            )
          }
          return (
            <SelectField
              key={purpose.id}
              label={wordOf(purpose)}
              value={purpose.chosen || DEFAULT}
              disabled={busy}
              onChange={(event) => void choose(purpose.id, event.target.value)}
              options={[
                { value: DEFAULT, label: defaultLabel(purpose) },
                ...(listed ? offered : purpose.chosen ? [{ value: purpose.chosen, label: purpose.chosen }] : []),
              ]}
              data-testid={`ki-purposes-${purpose.id}`}
            />
          )
        })}
        {view && models === null && (
          <div>
            <Button kind="secondary" icon="RefreshCw" busy={busy} disabled={!view.complete} onClick={() => void load()} testId="ki-purposes-load">
              {texts.purposes.load}
            </Button>
          </div>
        )}
      </div>
    </Card>
  )
}
