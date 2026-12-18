import { Workflow } from 'lucide-react'
import type { Task } from '../../../shared/types'
import { stepIndex, taskSteps } from '../orchestrator-task-view'
import { openOrchestratorTask, run, useMoly } from '../store'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

// Above a worktree an orchestrator leads: the task's four steps, and the way back to its orchestrator.
export function TaskStrip({ task }: { task: Task }): React.JSX.Element | null {
  const orchestrator = useMoly((store) => store.orchestrators[task.projectId])
  const led = orchestrator?.tasks.find(({ molyTaskId }) => molyTaskId === task.id)
  if (!orchestrator || !led) return null
  const now = stepIndex(led)
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-4 text-xs">
      <ol
        aria-label={t('orchestrator.strip.label', { title: led.title })}
        className="flex min-w-0 items-center gap-4"
      >
        {taskSteps(led, orchestrator).map((step, index) => (
          <li
            key={step.step}
            aria-current={index === now ? 'step' : undefined}
            title={step.text ?? undefined}
            className={`flex shrink-0 items-center gap-1.5 ${index === now ? 'font-medium text-fg' : 'text-muted'}`}
          >
            <StatusGlyph state={step.glyph} />
            {step.name}
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="btn btn-ghost ml-auto"
        title={t('orchestrator.strip.openTitle')}
        onClick={() => run(openOrchestratorTask(task.projectId, led.id))}
      >
        <Workflow aria-hidden="true" />
        {t('orchestrator.strip.open')}
      </button>
    </div>
  )
}
