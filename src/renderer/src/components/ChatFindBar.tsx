import { ChevronDown, ChevronUp, X } from 'lucide-react'
import type { ChatFind } from '../use-chat-find'
import { t } from '../strings/t'

export function ChatFindBar({ find }: { find: ChatFind }): React.JSX.Element {
  const status =
    find.query.trim() === ''
      ? ''
      : find.total === 0
        ? t('chat.find.none')
        : t('chat.find.count', { current: find.current, total: find.total })
  return (
    <div
      role="search"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        find.close()
      }}
      className="mx-auto flex w-full max-w-[720px] flex-none items-center gap-1.5 px-6 pt-2"
    >
      <input
        autoFocus
        data-chat-find
        className="h-7 min-w-0 flex-1 rounded-md border border-line bg-transparent px-2 text-xs text-fg outline-none"
        aria-label={t('chat.find.label')}
        placeholder={t('chat.find.label')}
        value={find.query}
        onChange={(event) => find.setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            find.step(event.shiftKey ? -1 : 1)
          }
        }}
      />
      <span role="status" className="num min-w-14 text-[11px] text-muted">
        {status}
      </span>
      <button
        type="button"
        className="btn"
        aria-label={t('chat.find.previous')}
        onClick={() => find.step(-1)}
      >
        <ChevronUp />
      </button>
      <button
        type="button"
        className="btn"
        aria-label={t('chat.find.next')}
        onClick={() => find.step(1)}
      >
        <ChevronDown />
      </button>
      <button type="button" className="btn" aria-label={t('chat.find.close')} onClick={find.close}>
        <X />
      </button>
    </div>
  )
}
