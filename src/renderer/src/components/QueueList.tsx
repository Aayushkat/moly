import { sessionMessages, messagePreview } from '../session-message'
import { handoverTitle } from '../handover-title'
import { COMPACT_LABELS } from '../compact-labels'
import { ArrowDown, ArrowUp, ChevronRight, GripVertical, Image, Pencil, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Markdown } from './aui/markdown'
import type { PendingPrompt, TurnOrigin } from '../../../shared/types'
import { editChips } from '../../../shared/image-chips'
import { isGoalCommand, placeOver } from '../../../shared/prompt-queue'
import { run } from '../store'
import { plural, t } from '../strings/t'

const ORIGIN_LABELS: Record<
  Exclude<TurnOrigin, 'user' | 'compact' | 'message'>,
  'queue.continue' | 'queue.spawn' | 'queue.handoff'
> = {
  continue: 'queue.continue',
  spawn: 'queue.spawn',
  transfer: 'queue.handoff',
  handoff: 'queue.handoff',
  handover: 'queue.handoff'
}

// Hidden at rest; they keep their space, so the columns never move.
const REVEAL =
  'opacity-0 transition-opacity duration-[140ms] group-focus-within:opacity-100 group-hover:opacity-100'

export function QueueList({
  sessionId,
  prompts,
  canSteer
}: {
  sessionId: string
  prompts: PendingPrompt[]
  canSteer: boolean
}): React.JSX.Element | null {
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const held = useRef<string | null>(null)
  useEffect(
    () => () => {
      if (held.current) run(window.moly.setPromptEditing(sessionId, held.current, false), sessionId)
    },
    [sessionId]
  )
  if (!prompts.length) return null

  const perform = (action: () => Promise<void>): void => {
    setBusy(true)
    run(
      action().finally(() => setBusy(false)),
      sessionId
    )
  }
  const cancel = (): void =>
    perform(async () => {
      if (held.current) await window.moly.setPromptEditing(sessionId, held.current, false)
      held.current = null
      setEditing(null)
    })
  const move = (id: string, overId: string): void => {
    const beforeId = placeOver(prompts, id, overId)
    if (beforeId !== undefined) perform(() => window.moly.movePrompt(sessionId, id, beforeId))
  }
  const users = prompts.filter((item) => item.origin === 'user')

  return (
    <section
      aria-label={t('queue.label')}
      className="mb-1.5 overflow-hidden rounded-md border border-line"
    >
      <h3 className="flex h-[30px] items-center px-2.5 text-xs font-semibold text-fg-2">
        {t('queue.title')}
        <span className="sep">·</span>
        <span className="num text-[11px] font-normal text-muted">{prompts.length}</span>
      </h3>
      <ol className={`overflow-y-auto ${editing || expanded ? '' : 'max-h-40'}`}>
        {prompts.map((prompt) => {
          const { origin } = prompt
          const movable = origin === 'user'
          const handover = origin === 'handover'
          const incoming = origin === 'message'
          const editable = movable || handover
          const compact = origin === 'compact'
          const message =
            prompt.origin === 'message' ? sessionMessages([prompt.text])[0] : undefined
          const label = compact
            ? t(COMPACT_LABELS[prompt.kind ?? 'smart'])
            : handover
              ? handoverTitle(prompt.text)
              : message
                ? t('chat.queuedMessage', {
                    label: message.sender.label,
                    text: messagePreview(message)
                  })
                : prompt.text
          const position = users.indexOf(prompt)
          const above = users[position - 1]
          const below = users[position + 1]
          return (
            <li
              key={prompt.id}
              className="group py-1 pr-1.5 pl-2.5 hover:bg-fill"
              onDragOver={(event) => {
                if (movable && !busy) event.preventDefault()
              }}
              onDrop={(event) => {
                event.preventDefault()
                move(event.dataTransfer.getData('application/x-moly-prompt'), prompt.id)
              }}
            >
              {editing === prompt.id ? (
                <form
                  className="ml-[26px]"
                  onSubmit={(event) => {
                    event.preventDefault()
                    perform(async () => {
                      await window.moly.editPrompt(sessionId, prompt.id, draft)
                      held.current = null
                      setEditing(null)
                    })
                  }}
                >
                  <textarea
                    autoFocus
                    aria-label={t('queue.edit')}
                    className={`input h-auto min-h-[60px] max-h-[50vh] w-full resize-none py-1.5 text-xs [field-sizing:content] ${handover ? 'num' : ''}`}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape' && !busy) cancel()
                    }}
                  />
                  <div className="mt-1.5 flex gap-1.5">
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={
                        busy ||
                        (!draft.trim() &&
                          editChips(prompt.text, draft, prompt.images).items.length === 0)
                      }
                    >
                      {t('queue.save')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={busy}
                      onClick={cancel}
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex h-6 items-center gap-1">
                  {movable && (
                    <button
                      type="button"
                      className={`icon-btn sm cursor-grab ${REVEAL}`}
                      draggable={!busy}
                      aria-label={t('queue.drag')}
                      title={t('queue.drag')}
                      onDragStart={(event) => {
                        event.dataTransfer.setData('application/x-moly-prompt', prompt.id)
                        event.dataTransfer.effectAllowed = 'move'
                      }}
                    >
                      <GripVertical />
                    </button>
                  )}
                  <div
                    className={`flex min-w-0 flex-1 items-center gap-2 text-xs ${movable || handover || incoming ? '' : 'pl-[26px]'}`}
                  >
                    {label &&
                      (handover || incoming ? (
                        <button
                          type="button"
                          className="flex min-w-0 items-center gap-1 text-left"
                          title={
                            incoming && !prompt.startsTurn ? t('queue.messageHint') : undefined
                          }
                          aria-expanded={expanded === prompt.id}
                          onClick={() => setExpanded(expanded === prompt.id ? null : prompt.id)}
                        >
                          <span className="flex w-[22px] shrink-0 justify-center">
                            <ChevronRight
                              className={`lucide size-3.5 shrink-0 ${expanded === prompt.id ? 'rotate-90' : ''}`}
                            />
                          </span>
                          <span className="truncate">{label}</span>
                        </button>
                      ) : (
                        <p className="min-w-0 truncate" title={label}>
                          {label}
                        </p>
                      ))}
                    {prompt.images.length > 0 && (
                      <span className="flex shrink-0 items-center gap-1 text-muted">
                        <Image className="size-3.5" />
                        {plural('images.count', prompt.images.length)}
                      </span>
                    )}
                  </div>
                  {editable || compact || incoming ? (
                    <span className={`flex shrink-0 items-center gap-0.5 ${REVEAL}`}>
                      {incoming && (
                        <button
                          type="button"
                          className="btn btn-ghost"
                          disabled={busy}
                          onClick={() =>
                            perform(() => window.moly.sendQueuedMessage(sessionId, prompt.id))
                          }
                        >
                          {t('queue.sendNow')}
                        </button>
                      )}
                      {editable && (
                        <>
                          {movable && (
                            <>
                              <button
                                type="button"
                                className="icon-btn sm"
                                aria-label={t('queue.up')}
                                title={t('queue.up')}
                                disabled={busy || !above}
                                onClick={() => above && move(prompt.id, above.id)}
                              >
                                <ArrowUp />
                              </button>
                              <button
                                type="button"
                                className="icon-btn sm"
                                aria-label={t('queue.down')}
                                title={t('queue.down')}
                                disabled={busy || !below}
                                onClick={() => below && move(prompt.id, below.id)}
                              >
                                <ArrowDown />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className="icon-btn sm"
                            aria-label={t('queue.edit')}
                            title={t('queue.edit')}
                            disabled={busy}
                            onClick={() =>
                              perform(async () => {
                                if (held.current) {
                                  await window.moly.setPromptEditing(sessionId, held.current, false)
                                  held.current = null
                                }
                                if (handover) {
                                  held.current = prompt.id
                                  try {
                                    await window.moly.setPromptEditing(sessionId, prompt.id, true)
                                  } catch (error) {
                                    held.current = null
                                    throw error
                                  }
                                }
                                setDraft(prompt.text)
                                setEditing(prompt.id)
                              })
                            }
                          >
                            <Pencil />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="icon-btn sm"
                        aria-label={t('queue.delete')}
                        title={t('queue.delete')}
                        disabled={busy}
                        onClick={() =>
                          perform(() => window.moly.deletePrompt(sessionId, prompt.id))
                        }
                      >
                        <Trash2 />
                      </button>
                    </span>
                  ) : (
                    <span className="shrink-0 text-[11px] text-muted">
                      {t(ORIGIN_LABELS[origin])}
                    </span>
                  )}
                  {canSteer && (
                    <span className="flex w-[52px] shrink-0 justify-end">
                      {movable && !isGoalCommand(prompt.text) && (
                        <button
                          type="button"
                          className="btn btn-ghost"
                          title={t('queue.steerHint')}
                          disabled={busy}
                          onClick={() =>
                            perform(() => window.moly.steerPrompt(sessionId, prompt.id))
                          }
                        >
                          {t('queue.steer')}
                        </button>
                      )}
                    </span>
                  )}
                </div>
              )}
              {(handover || incoming) && expanded === prompt.id && editing !== prompt.id && (
                <div className="ml-[26px] max-h-[50vh] overflow-y-auto py-2 pr-2 text-xs text-fg-2">
                  <Markdown text={message?.text ?? prompt.text} />
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
