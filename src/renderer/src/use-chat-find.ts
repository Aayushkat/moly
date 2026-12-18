import { useEffect, useMemo, type RefObject } from 'react'
import { blockToOpen, findInChat, locateMessage, stepMatch } from './chat-find'
import { messageForItem } from './chat-thread'
import type { FoldItem } from './chat-folds'
import { closeChatFind, setChatFind, toggleFold, useMoly } from './store'

export interface ChatFind {
  query: string
  // The match shown, counted from 1; 0 when nothing matches.
  current: number
  total: number
  setQuery: (query: string) => void
  step: (step: 1 | -1) => void
  close: () => void
}

const SCROLL_FRAMES = 10

// The find bar over the chat, opened by the find shortcut. A match inside a folded block opens the
// block, then the chat scrolls to the message and marks it; closing the bar folds the blocks it
// opened again. It searches what the chat holds, so an orchestrator day held only in the archive
// is not found.
export function useChatFind(
  sessionId: string,
  items: readonly FoldItem[],
  openFolds: readonly string[],
  chatRef: RefObject<HTMLElement | null>
): ChatFind | null {
  const chatItems = useMoly((store) => store.chats[sessionId])
  const pending = useMoly((store) => store.pendingReveal)
  useEffect(() => {
    if (pending?.sessionId !== sessionId || !pending.loaded) return
    const target = locateMessage(items, messageForItem(chatItems ?? [], pending.itemId))?.messageId
    const index = findInChat(items, pending.query, target).findIndex(
      (match) => match.messageId === target
    )
    useMoly.setState({
      chatFind: { sessionId, query: pending.query, index: Math.max(0, index), opened: [], target },
      pendingReveal: null
    })
  }, [pending, sessionId, items, chatItems])
  const stored = useMoly((store) => store.chatFind)
  const find = stored?.sessionId === sessionId ? stored : null
  const matches = useMemo(
    () => findInChat(items, find?.query ?? '', find?.target),
    [items, find?.query, find?.target]
  )
  const at = Math.min(find?.index ?? 0, matches.length - 1)
  const match = matches.at(at)
  const messageId = match?.messageId
  const folded = blockToOpen(match, openFolds) !== undefined

  useEffect(() => {
    const foldId = blockToOpen(match, useMoly.getState().openFolds[sessionId] ?? [])
    if (foldId === undefined) return
    const current = useMoly.getState().chatFind
    if (current?.sessionId === sessionId && !current.opened.includes(foldId))
      setChatFind({ ...current, opened: [...current.opened, foldId] })
    toggleFold(sessionId, foldId)
    // Only a new match opens its block, so a block the author folds again stays folded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageId, sessionId])

  useEffect(() => {
    if (messageId === undefined || folded) return
    let frame = 0
    let tries = 0
    let found: Element | null = null
    // The messages of a block just opened reach the page a frame or two later.
    const reveal = (): void => {
      found = chatRef.current?.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`) ?? null
      if (found) {
        found.setAttribute('data-found', '')
        found.scrollIntoView({ block: 'center' })
      } else if (++tries < SCROLL_FRAMES) frame = requestAnimationFrame(reveal)
    }
    reveal()
    return () => {
      cancelAnimationFrame(frame)
      found?.removeAttribute('data-found')
    }
  }, [messageId, folded, chatRef])

  if (find === null) return null
  return {
    query: find.query,
    current: at + 1,
    total: matches.length,
    setQuery: (query) => setChatFind({ ...find, query, index: 0, target: undefined }),
    step: (step) => {
      if (matches.length > 0) setChatFind({ ...find, index: stepMatch(at, matches.length, step) })
    },
    close: () => {
      closeChatFind(find)
      useMoly.setState({ composerFocusFor: sessionId })
    }
  }
}
