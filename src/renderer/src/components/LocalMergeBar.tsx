import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { offersLocalMerge, queuePlace } from '../../../shared/local-merge'
import type { AppState, LocalMergeBar as Bar, Session, Task } from '../../../shared/types'
import type { GlyphState } from '../glyphs'
import { openOrchestratorTask, run, useMoly } from '../store'
import { plural, t } from '../strings/t'
import { HandOverDialog } from './HandOverDialog'
import { StatusGlyph } from './StatusGlyph'

const GLYPH: Record<Exclude<Bar['kind'], 'none'>, GlyphState> = {
  ask: 'info',
  given: 'info',
  merged: 'done',
  'in-folder': 'done',
  unsaved: 'warning',
  clash: 'warning'
}

// Under the chat of a finished session in a project without a remote: its work and the local
// folder. A new turn, a change to the task's record or its place in the queue hides the old bar
// until it is read anew; a return to the window, where the folder may have moved, and a failed
// action read it anew behind the bar shown.
export function LocalMergeBar({
  state,
  session,
  task
}: {
  state: AppState
  session: Session
  task: Task
}): React.JSX.Element | null {
  const offered = offersLocalMerge(state, session)
  const orchestratorTask = useMoly((store) =>
    store.orchestrators[task.projectId]?.tasks.find(({ molyTaskId }) => molyTaskId === task.id)
  )
  const place = useMoly((store) => {
    const orchestrator = store.orchestrators[task.projectId]
    return orchestrator ? queuePlace(orchestrator, task.id) : null
  })
  const [busy, setBusy] = useState(false)
  const [handing, setHanding] = useState(false)
  const [rechecks, setRechecks] = useState(0)
  const [latest, setLatest] = useState<{ readFor: string; bar: Bar } | null>(null)
  const readFor = [
    session.id,
    session.status,
    JSON.stringify(task.localMerge ?? {}),
    task.localMerge?.given === true ? place : null
  ].join('|')
  const recheck = (): void => setRechecks((count) => count + 1)
  useEffect(() => {
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [])
  useEffect(() => {
    if (!offered) return
    let current = true
    run(
      window.moly.readLocalMerge(session.id).then((bar) => {
        if (current) setLatest({ readFor, bar })
      }),
      session.id
    )
    return () => {
      current = false
    }
  }, [offered, readFor, rechecks, session.id])

  const bar = offered && latest?.readFor === readFor ? latest.bar : null
  if (!bar || bar.kind === 'none') return null

  const perform = (action: () => Promise<unknown>): void => {
    setBusy(true)
    run(
      action()
        .catch((error: unknown) => {
          recheck()
          throw error
        })
        .finally(() => setBusy(false)),
      session.id
    )
  }
  const button = (
    label: string,
    action: () => Promise<unknown>,
    look: 'primary' | 'plain' | 'ghost' = 'plain'
  ): React.JSX.Element => (
    <button
      type="button"
      className={look === 'plain' ? 'btn' : `btn btn-${look}`}
      disabled={busy}
      onClick={() => perform(action)}
    >
      {label}
    </button>
  )
  const give = 'orchestrator' in bar && bar.orchestrator && (
    <button type="button" className="btn" disabled={busy} onClick={() => setHanding(true)}>
      {t('localMerge.bar.give')}
    </button>
  )
  const savePatch = button(t('localMerge.bar.savePatch'), () =>
    window.moly.saveLocalMergePatch(task.id)
  )
  const openFolder = button(
    t('localMerge.bar.openFolder'),
    () => window.moly.openProjectFolder(task.projectId),
    'ghost'
  )
  const tryAgain = button(t('localMerge.bar.tryAgain'), () =>
    window.moly.mergeIntoLocal(session.id, false)
  )
  const files = 'files' in bar && bar.files.length > 0 && (
    <ul
      aria-label={t('localMerge.bar.files')}
      className="max-h-24 w-full overflow-y-auto pl-[1.375rem] font-mono text-muted"
    >
      {bar.files.map((file) => (
        <li key={file} className="truncate" title={file}>
          {file}
        </li>
      ))}
    </ul>
  )

  const content = ((): { text: string; actions: React.ReactNode } => {
    switch (bar.kind) {
      case 'ask':
        return {
          text: plural('localMerge.bar.ahead', bar.ahead),
          actions: (
            <>
              {button(
                t('localMerge.bar.merge'),
                () => window.moly.mergeIntoLocal(session.id, false),
                'primary'
              )}
              {give}
              {button(t('localMerge.bar.always'), () =>
                window.moly.mergeIntoLocal(session.id, true)
              )}
              {savePatch}
              {button(
                t('localMerge.bar.notNow'),
                () => window.moly.notNowLocalMerge(task.id),
                'ghost'
              )}
            </>
          )
        }
      case 'merged':
        return {
          text: t('localMerge.bar.merged'),
          actions: (
            <>
              {button(t('localMerge.bar.undo'), () => window.moly.undoLocalMerge(task.id))}
              {openFolder}
              <button
                type="button"
                className="icon-btn"
                aria-label={t('localMerge.bar.hide')}
                title={t('localMerge.bar.hide')}
                disabled={busy}
                onClick={() => perform(() => window.moly.hideLocalMerge(task.id))}
              >
                <X />
              </button>
            </>
          )
        }
      case 'in-folder':
        return { text: t('localMerge.bar.inFolder'), actions: openFolder }
      case 'unsaved':
        return {
          text: t('localMerge.bar.unsaved'),
          actions: (
            <>
              {tryAgain}
              {savePatch}
            </>
          )
        }
      case 'clash':
        return {
          text: t('localMerge.bar.clash'),
          actions: (
            <>
              {button(t('localMerge.bar.askFix'), () => window.moly.askSessionToFix(session.id))}
              {tryAgain}
              {give}
              {savePatch}
            </>
          )
        }
      case 'given':
        return {
          text: t('localMerge.bar.given', { place: bar.place }),
          actions:
            orchestratorTask &&
            button(t('localMerge.bar.openInOrchestrator'), () =>
              openOrchestratorTask(task.projectId, orchestratorTask.id)
            )
        }
    }
  })()

  return (
    <section
      aria-label={t('localMerge.bar.label')}
      className="card mb-2 flex flex-wrap items-center gap-2.5 px-2.5 py-2 text-xs"
    >
      <p role="status" className="flex min-w-60 flex-1 items-center gap-2">
        <StatusGlyph state={GLYPH[bar.kind]} />
        <span>{content.text}</span>
      </p>
      {content.actions}
      {files}
      {handing && (
        <HandOverDialog
          sessionId={session.id}
          onConfirm={(way) =>
            window.moly.giveLocalMergeToOrchestrator(session.id, way).catch((error: unknown) => {
              recheck()
              throw error
            })
          }
          onClose={() => setHanding(false)}
        />
      )}
    </section>
  )
}
