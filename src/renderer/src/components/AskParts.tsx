import { ArrowRight, CornerDownLeft } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { AgentKind } from '../../../shared/types'
import { pickReason, type BulkRefusal, type SpaceTagData } from '../board-model'
import { ageLabel } from '../format'
import { setReplyDraft } from '../board-answers'
import { select, useMoly } from '../store'
import { t } from '../strings/t'
import { AgentLogo } from './AgentLogo'
import { PickBox } from './PickBox'
import { SpaceTag } from './SpaceTag'
import { StatusGlyph } from './StatusGlyph'

export interface AskWho {
  sessionId: string
  agent: AgentKind
  name: string
  worktree: string
  space: SpaceTagData | null
  since: string
  helper: string | null
  refusal: BulkRefusal | null
}

export function AskHead({ who, now }: { who: AskWho; now: Date }): React.JSX.Element {
  const place = [who.worktree, pickReason(who.refusal)].filter(Boolean).join(' · ')
  return (
    <div className="flex min-w-0 items-center gap-2">
      <PickBox
        sessionId={who.sessionId}
        name={who.name}
        worktree={who.worktree}
        refusal={who.refusal}
      />
      <StatusGlyph state="waiting" />
      <AgentLogo agent={who.agent} />
      <b className="max-w-[40%] shrink-0 truncate font-medium">{who.name}</b>
      {who.helper && (
        <span className="shrink-0 text-muted">{t('needsYou.helper', { helper: who.helper })}</span>
      )}
      <span className="flex min-w-0 items-center gap-1.5 text-muted">
        {who.space && <SpaceTag always space={who.space} />}
        <span className="truncate" title={place}>
          {place}
        </span>
      </span>
      <span className="num ml-auto shrink-0 text-[11px] text-muted">
        {ageLabel(who.since, now)}
      </span>
    </div>
  )
}

// Where an orchestrator's card comes from: on the Board, its project and, unless filtered, its space.
export interface CardPlace {
  project: string
  space: SpaceTagData | null
}

export function AskPlace({
  place,
  title
}: {
  place?: CardPlace
  title: string
}): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-muted">
      {place?.space && <SpaceTag always space={place.space} />}
      <span className="truncate" title={title}>
        {place ? `${place.project} · ${title}` : title}
      </span>
    </span>
  )
}

export function AskBody({ children }: { children: ReactNode }): React.JSX.Element {
  return <div className="mt-2 mb-2.5 ml-(--ask-indent) min-w-0">{children}</div>
}

export function AskActions({ children }: { children: ReactNode }): React.JSX.Element {
  return <div className="ml-(--ask-indent) flex flex-wrap items-center gap-1.5">{children}</div>
}

export function OpenChat({ sessionId }: { sessionId: string }): React.JSX.Element {
  return (
    <button type="button" className="btn btn-ghost ml-auto" onClick={() => select(sessionId)}>
      {t('needsYou.openChat')}
      <ArrowRight />
    </button>
  )
}

// Shows why the last answer from this card did not get through.
export function AskError({
  sessionId,
  draftKey
}: {
  sessionId: string
  draftKey: string
}): React.JSX.Element | null {
  const replyError = useMoly((store) => store.replyErrors[draftKey])
  const actionError = useMoly((store) => store.actionErrors[sessionId])
  if (!replyError && !actionError) return null
  return (
    <p className="mt-2 ml-(--ask-indent) text-xs text-st-error">
      {replyError ? `${t('needsYou.sendFailed')} ${replyError}` : actionError}
    </p>
  )
}

export function ReplyField({
  draftKey,
  label,
  placeholder,
  sendLabel,
  autoFocus = false,
  onSend
}: {
  draftKey: string
  label: string
  placeholder: string
  sendLabel: string
  autoFocus?: boolean
  onSend: (text: string) => Promise<void>
}): React.JSX.Element {
  const text = useMoly((store) => store.replyDrafts[draftKey] ?? '')
  const [sending, setSending] = useState(false)
  const ready = text.trim() !== '' && !sending
  const send = (): void => {
    if (!ready) return
    setSending(true)
    void onSend(text.trim()).finally(() => setSending(false))
  }
  return (
    <label className="reply-field">
      <input
        aria-label={label}
        placeholder={placeholder}
        value={text}
        autoFocus={autoFocus}
        onChange={(event) => setReplyDraft(draftKey, event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          send()
        }}
      />
      <button
        type="button"
        className="reply-send"
        aria-label={sendLabel}
        title={sendLabel}
        disabled={!ready}
        onClick={send}
      >
        <CornerDownLeft />
      </button>
    </label>
  )
}
