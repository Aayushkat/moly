import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ChevronDown } from 'lucide-react'
import type { QuickReplyState } from '../../../shared/types'
import { dialogOpen, isTextEntry } from '../dom'
import { plural, t } from '../strings/t'

const MAX_KEYED = 4
const AUTO_COLLAPSE_SHARE = 0.4

function holdsText(target: EventTarget | null): boolean {
  return (
    isTextEntry(target) &&
    !(
      (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
      target.value === ''
    )
  )
}

function inComposer(element: Element | null): boolean {
  return element?.closest('.composer') != null
}

// eslint-disable-next-line react-refresh/only-export-components
export function coversTooMuch(cardHeight: number, chatHeight: number): boolean {
  return chatHeight > 0 && cardHeight > chatHeight * AUTO_COLLAPSE_SHARE
}

export function QuickReplies({
  value,
  onReply,
  onOther,
  agent,
  chatRef,
  collapsed,
  onCollapsedChange
}: {
  value: QuickReplyState | undefined
  onReply: (choice: number[]) => void
  onOther: () => void
  agent: string
  chatRef: RefObject<HTMLDivElement | null>
  collapsed: boolean | undefined
  onCollapsedChange: (collapsed: boolean) => void
}): React.JSX.Element | null {
  const cardRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  const [state, setState] = useState<{ id: string; picked: number[]; active: number | null }>({
    id: '',
    picked: [],
    active: null
  })
  const current = state.id === value?.id ? state : { id: value?.id ?? '', picked: [], active: null }
  const secret = value?.kind === 'native' && value.secret
  const options = value && !value.loading && !secret ? value.replies : []
  const multiple = value?.kind === 'native' && value.multiple

  useLayoutEffect(() => {
    const card = cardRef.current
    const chat = chatRef.current
    if (!card || !chat || collapsed !== undefined) return
    const measure = (): void => {
      if (!coversTooMuch(card.offsetHeight, chat.clientHeight)) return
      if (card.contains(document.activeElement)) refocus.current = true
      onCollapsedChange(true)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(chat)
    return () => observer.disconnect()
  }, [chatRef, collapsed, onCollapsedChange, value])

  useLayoutEffect(() => {
    if (!refocus.current) return
    toggleRef.current?.focus()
    refocus.current = false
  }, [collapsed])

  const choose = (index: number): void => {
    if (!multiple) onReply([index])
    else
      setState({
        ...current,
        picked: current.picked.includes(index)
          ? current.picked.filter((entry) => entry !== index)
          : [...current.picked, index]
      })
  }

  useEffect(() => {
    if (collapsed || !options.length) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat || event.defaultPrevented || event.shiftKey) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (dialogOpen()) return
      if (event.key === 'Escape') {
        const target = event.target
        const insideCard = target instanceof Node && cardRef.current?.contains(target)
        if (
          target !== document.body &&
          !insideCard &&
          !(target instanceof Element && inComposer(target))
        )
          return
        if (insideCard) refocus.current = true
        onCollapsedChange(true)
        event.preventDefault()
        return
      }
      if (holdsText(event.target)) return
      const number = Number(event.key)
      const base = current.active ?? 0
      if (number >= 1 && number <= Math.min(MAX_KEYED, options.length)) {
        if (isTextEntry(event.target)) return
        choose(number - 1)
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const step = event.key === 'ArrowDown' ? 1 : -1
        setState({ ...current, active: (base + step + options.length) % options.length })
      } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) choose(base)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!value) return null
  if (secret && value.restored)
    return (
      <div className="mb-2 min-h-8">
        <p className="text-xs text-fg-2">{t('quickReplies.secretRestart')}</p>
      </div>
    )
  if (secret)
    return (
      <div className="mb-2 min-h-8 space-y-1.5">
        {value.question && <p className="text-xs text-fg-2">{value.question}</p>}
        <p className="text-xs text-fg-2">{t('quickReplies.secretAnswer')}</p>
      </div>
    )
  if (value.loading)
    return (
      <div role="status" aria-label={t('quickReplies.preparing')} className="mb-2 min-h-8 pt-3">
        <div className="h-0.5 motion-safe:animate-pulse rounded bg-fill-2" />
      </div>
    )
  if (collapsed)
    return (
      <button
        type="button"
        ref={toggleRef}
        aria-expanded={false}
        className="mb-1.5 flex h-8 w-full items-center rounded-md border border-line bg-bg px-2.5 text-left text-xs text-fg-2 hover:bg-fill"
        onMouseDown={(event) => {
          if (event.button === 0 && inComposer(document.activeElement)) event.preventDefault()
        }}
        onClick={() => {
          refocus.current = !inComposer(document.activeElement)
          onCollapsedChange(false)
        }}
      >
        <span className="shrink-0 text-muted">
          {plural('quickReplies.summary', options.length, { agent })}
        </span>
        <span className="sep">{'·'}</span>
        <span className="min-w-0 truncate mr-1.5">{value.question}</span>
        <ChevronDown className="lucide ml-auto size-3.5 shrink-0 rotate-180" aria-hidden="true" />
      </button>
    )
  return (
    <div
      ref={cardRef}
      role="group"
      aria-label={value.question || undefined}
      className={value.question ? 'qc relative mb-2' : 'qc relative mb-2 pt-8'}
    >
      <button
        type="button"
        aria-label={t('quickReplies.collapse')}
        ref={toggleRef}
        className="icon-btn absolute top-[5px] right-1.5 text-muted"
        onClick={() => {
          refocus.current = true
          onCollapsedChange(true)
        }}
      >
        <ChevronDown className="lucide size-3.5" aria-hidden="true" />
      </button>
      {value.question && (
        <div className="qc-head pr-9">
          {value.label && <span className="qc-tag">{value.label}</span>}
          {value.question}
        </div>
      )}
      {value.replies.map((reply, index) => {
        const on = current.picked.includes(index)
        return (
          <button
            key={index}
            type="button"
            className="qc-row"
            data-active={index === current.active || undefined}
            data-recommended={reply.recommended || undefined}
            aria-pressed={multiple ? on : undefined}
            onClick={() => choose(index)}
          >
            {multiple ? (
              <span aria-hidden="true" className="qc-box" data-on={on || undefined} />
            ) : index < MAX_KEYED ? (
              <kbd aria-hidden="true" className="qc-key">
                {index + 1}
              </kbd>
            ) : (
              <span aria-hidden="true" className="qc-key invisible" />
            )}
            <span>
              <span className="qc-text">{reply.text}</span>
              {reply.recommended && <span className="qc-rec">{t('quickReplies.recommended')}</span>}
              {reply.description && <span className="qc-desc">{reply.description}</span>}
            </span>
          </button>
        )
      })}
      <div className="qc-foot">
        <button type="button" className="qc-else" onClick={onOther}>
          {t('quickReplies.elsewhere')}
        </button>
        <span className="qc-hint">{t('quickReplies.hint')}</span>
        {multiple && (
          <button
            type="button"
            className="btn btn-primary text-xs"
            disabled={!current.picked.length}
            onClick={() => onReply(current.picked)}
          >
            {current.picked.length
              ? t('quickReplies.submit', { count: current.picked.length })
              : t('quickReplies.submitNone')}
          </button>
        )}
      </div>
    </div>
  )
}
