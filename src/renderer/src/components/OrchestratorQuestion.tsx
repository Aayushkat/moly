import { Clock } from 'lucide-react'
import { useState } from 'react'
import { runLabel } from '../../../shared/orchestrator/builders'
import { questionDeadline } from '../../../shared/orchestrator/questions'
import type {
  OrchestratorQuestion,
  OrchestratorSettings,
  OrchestratorState,
  OrchestratorTask
} from '../../../shared/orchestrator/state'
import type { AppState } from '../../../shared/types'
import { setReplyDraft } from '../board-answers'
import { openQuestions, type LedBuilder } from '../board-orchestrators'
import { ageLabel, errorMessage, messageTimeLabel } from '../format'
import { orchestratorQuestionDraftKey } from '../reply-drafts'
import { t } from '../strings/t'
import { AgentLogo } from './AgentLogo'
import { AskActions, AskBody, AskPlace, OpenChat, ReplyField, type CardPlace } from './AskParts'
import { StatusGlyph } from './StatusGlyph'

// The orchestrator's open questions, above its conversation's composer.
export function OrchestratorQuestions({
  state,
  orchestrator
}: {
  state: AppState
  orchestrator: OrchestratorState
}): React.JSX.Element | null {
  const now = new Date()
  const open = openQuestions(state, orchestrator)
  if (!open.length) return null
  return (
    <div className="mb-2 grid gap-2">
      {open.map(({ question, task, builder }) => (
        <QuestionCard
          key={question.id}
          projectId={orchestrator.projectId}
          question={question}
          task={task}
          builder={builder}
          settings={orchestrator.settings}
          now={now}
        />
      ))}
    </div>
  )
}

// A builder's question: its options as buttons, the suggested one first, and a field for an
// answer of the author's own. Only its task waits.
export function QuestionCard({
  projectId,
  question,
  task,
  builder,
  settings,
  place,
  now
}: {
  projectId: string
  question: OrchestratorQuestion
  task: OrchestratorTask
  builder: LedBuilder | null
  settings: Pick<OrchestratorSettings, 'decideQuestionsAfterMinutes' | 'quietHours'>
  place?: CardPlace
  now: Date
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const draftKey = orchestratorQuestionDraftKey(question.id)
  const agent = builder?.agent ?? task.builder.agent
  const name = builder?.label ?? runLabel(task.builder)
  const answer = (text: string): Promise<void> => {
    setBusy(true)
    setFailure(null)
    return window.moly
      .answerOrchestratorQuestion(projectId, question.id, text)
      .then(() => setReplyDraft(draftKey, ''))
      .catch((error: unknown) => setFailure(errorMessage(error)))
      .finally(() => setBusy(false))
  }
  return (
    <article
      className="ask"
      aria-label={t('orchestrator.question.label', { agent: name, title: task.title })}
    >
      <div className="flex min-w-0 items-center gap-2">
        <StatusGlyph state="waiting" />
        <AgentLogo agent={agent} />
        <b className="max-w-[40%] shrink-0 truncate font-medium">{name}</b>
        <AskPlace place={place} title={task.title} />
        <span className="num ml-auto shrink-0 text-[11px] text-muted">
          {ageLabel(question.askedAt, now)}
        </span>
      </div>
      <AskBody>
        <p className="max-w-[68ch] whitespace-pre-wrap text-fg-2">{question.text}</p>
        {question.options.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {question.options.map((option) => (
              <button
                key={option}
                type="button"
                className={option === question.suggested ? 'btn btn-primary' : 'btn'}
                disabled={busy}
                onClick={() => void answer(option)}
              >
                {option}
              </button>
            ))}
          </div>
        )}
      </AskBody>
      <AskActions>
        <ReplyField
          draftKey={draftKey}
          label={t('orchestrator.question.answer', { agent: name })}
          placeholder={t('orchestrator.question.ownAnswer')}
          sendLabel={t('orchestrator.question.send')}
          onSend={answer}
        />
        {builder && <OpenChat sessionId={builder.sessionId} />}
      </AskActions>
      <p className="mt-2 ml-[22px] flex items-center gap-1.5 text-xs text-muted">
        <Clock className="lucide size-3.5 shrink-0" aria-hidden="true" />
        {deadlineLine(question, name, settings, now)}
      </p>
      {failure && (
        <p role="alert" className="mt-1.5 ml-[22px] text-xs text-st-error">
          {failure}
        </p>
      )}
    </article>
  )
}

function deadlineLine(
  question: OrchestratorQuestion,
  agent: string,
  settings: Pick<OrchestratorSettings, 'decideQuestionsAfterMinutes' | 'quietHours'>,
  now: Date
): string {
  const deadline = questionDeadline(question.askedAt, settings)
  if (deadline === null) return t('orchestrator.question.waits')
  const time = messageTimeLabel(deadline.toISOString(), now)
  return question.suggested === null
    ? t('orchestrator.question.decidesOwnAt', { agent, time })
    : t('orchestrator.question.decidesAt', { agent, answer: question.suggested, time })
}
