import { Disclosure } from '../Disclosure'
import type { StepsArgs, ToolStep } from '../../chat-thread'
import { durationLabel } from '../../format'
import { plural, t } from '../../strings/t'
import { ReasoningPart, ThumbnailPart, ToolRow } from './parts'

function summary(steps: ToolStep[]): string {
  const count = plural('chat.steps', steps.length)
  if (steps.some((step) => !step.completedAt)) return count
  const start = Date.parse(steps[0]?.startedAt ?? '')
  const end = Date.parse(steps.at(-1)?.completedAt ?? '')
  const seconds = Math.max(0, (end - start) / 1000)
  if (!Number.isFinite(seconds) || seconds < 1) return count
  return t('chat.stepsSummary', { steps: count, duration: durationLabel(seconds) })
}

export function ToolSteps({ steps }: StepsArgs): React.JSX.Element | null {
  const tools = steps.filter((step): step is ToolStep => 'title' in step)
  if (!tools.length) return null
  return (
    <Disclosure label={summary(tools)}>
      {steps.map((step) =>
        'text' in step ? (
          <ReasoningPart key={step.id} text={step.text} />
        ) : (
          <div key={step.id}>
            <ToolRow details={{ title: step.title, status: step.status }} result={step.output} />
            {step.images?.map((image, index) => (
              <div key={index} className="mt-1">
                <ThumbnailPart image={image} />
              </div>
            ))}
          </div>
        )
      )}
    </Disclosure>
  )
}
