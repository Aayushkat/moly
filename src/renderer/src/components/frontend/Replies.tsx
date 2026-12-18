import { Undo2 } from 'lucide-react'
import { useState } from 'react'
import type { FrontendTurn } from '../../../../shared/frontend-mode'
import type { ConsoleWindow } from '../../../../shared/types'
import { errorMessage } from '../../format'
import { useMoly } from '../../store'
import { plural, t } from '../../strings/t'

const NO_TURNS: FrontendTurn[] = []

type RevertCell =
  { kind: 'state'; text: string; failed: boolean } | { kind: 'action'; text: string }

function revertCell(turn: FrontendTurn): RevertCell {
  if (turn.revertedAt) return { kind: 'state', text: t('frontend.reverted'), failed: false }
  if (turn.tooMany !== null)
    return {
      kind: 'state',
      text: t('frontend.tooManyFiles', { count: turn.tooMany }),
      failed: false
    }
  if (turn.error !== null) return { kind: 'state', text: turn.error, failed: true }
  return {
    kind: 'action',
    text:
      turn.overlap.length > 0
        ? t('frontend.revertWith', { labels: turn.overlap.join(', ') })
        : t('frontend.revert')
  }
}

function Reply({
  turn,
  revert,
  consoleWindow
}: {
  turn: FrontendTurn
  revert: (turn: FrontendTurn) => void
  consoleWindow: ConsoleWindow | null
}): React.JSX.Element {
  const count = turn.tooMany ?? turn.files.length
  const cell = revertCell(turn)
  return (
    <li className="min-w-0 px-2.5 py-1">
      <div className="flex min-w-0 items-center gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate" title={turn.reply}>
          {turn.reply || t('frontend.noReply')}
        </span>
        <span className="num flex-none text-muted">{plural('frontend.files', count)}</span>
        <span className="flex w-28 flex-none justify-end">
          {cell.kind === 'action' ? (
            <button
              type="button"
              className="btn max-w-full"
              title={cell.text}
              onClick={() => revert(turn)}
            >
              <Undo2 className="lucide size-3.5" />
              <span className="truncate">{cell.text}</span>
            </button>
          ) : (
            <span
              className={`truncate ${cell.failed ? 'text-st-error' : 'text-muted'}`}
              title={cell.text}
            >
              {cell.text}
            </span>
          )}
        </span>
      </div>
      {turn.notCovered.length > 0 && (
        <p className="truncate text-[11px] text-muted">
          {t('frontend.notCovered', { paths: turn.notCovered.join(', ') })}
        </p>
      )}
      {consoleWindow && <ConsoleMessages consoleWindow={consoleWindow} />}
    </li>
  )
}

function ConsoleMessages({ consoleWindow }: { consoleWindow: ConsoleWindow }): React.JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const act = (action: () => Promise<unknown>): void => {
    setPending(true)
    setError(null)
    void action()
      .catch((failure: unknown) => setError(errorMessage(failure)))
      .finally(() => setPending(false))
  }
  return (
    <section aria-label={t('frontend.consoleErrors')} className="py-1 text-xs">
      <p className="pt-1 text-xs font-medium text-fg-2">
        {t(
          consoleWindow.operation.kind === 'edit'
            ? 'frontend.consoleEditErrors'
            : 'frontend.consoleErrors'
        )}
      </p>
      {consoleWindow.errors.map((text) => (
        <pre
          key={text}
          className="whitespace-pre-wrap break-words py-1 text-[11px] leading-4 text-st-error"
        >
          {text}
        </pre>
      ))}
      {error && (
        <p role="alert" className="text-st-error">
          {error}
        </p>
      )}
      <div className="flex gap-1.5 pt-1">
        <button
          type="button"
          className="btn"
          disabled={pending}
          onClick={() => act(() => window.moly.sendConsoleErrors(consoleWindow.sessionId))}
        >
          {t('frontend.sendConsoleErrors')}
        </button>
        <button
          type="button"
          className="btn"
          disabled={pending}
          onClick={() => act(() => window.moly.dismissConsoleErrors(consoleWindow.sessionId))}
        >
          {t('frontend.dismissConsoleErrors')}
        </button>
      </div>
    </section>
  )
}

export function Replies({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const all = useMoly((store) => store.state?.frontendTurns ?? NO_TURNS)
  const consoleWindow = useMoly((store) => store.frontendConsole[sessionId] ?? null)
  const [error, setError] = useState<string | null>(null)
  const turns = all
    .filter((turn) => turn.sessionId === sessionId && turn.endedAt !== null)
    .reverse()
  const shown = consoleWindow && consoleWindow.errors.length > 0 ? consoleWindow : null
  if (turns.length === 0 && shown?.operation.kind !== 'edit') return null
  const revert = (turn: FrontendTurn): void => {
    setError(null)
    void window.moly
      .revertFrontendTurn(turn.taskId, turn.id)
      .catch((failure: unknown) => setError(errorMessage(failure)))
  }
  return (
    <div className="flex max-h-60 min-h-0 flex-none flex-col overflow-y-auto border-t border-line">
      {shown?.operation.kind === 'edit' && (
        <div className="px-2.5">
          <ConsoleMessages key={shown.operation.editId} consoleWindow={shown} />
        </div>
      )}
      {error && (
        <p role="alert" className="px-2.5 pt-1 text-xs text-st-error">
          {error}
        </p>
      )}
      <ol aria-label={t('frontend.replies')} className="py-1">
        {turns.map((turn) => (
          <Reply
            key={turn.id}
            turn={turn}
            revert={revert}
            consoleWindow={
              shown?.operation.kind === 'batch' && shown.operation.turnId === turn.id ? shown : null
            }
          />
        ))}
      </ol>
    </div>
  )
}
