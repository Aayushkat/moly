import { useEffect, useState } from 'react'
import type { ConversationResult } from '../../shared/types'
import { errorMessage } from './format'

export function useConversationSearch(
  spaceId: string | undefined,
  query: string
): { matches: ConversationResult[]; failure: string | null } {
  const text = query.trim()
  const [result, setResult] = useState<{
    spaceId: string
    text: string
    matches: ConversationResult[]
    failure: string | null
  }>()
  useEffect(() => {
    if (!spaceId || text.length < 2 || text.startsWith('>')) return
    let current = true
    const timer = setTimeout(() => {
      window.moly.searchConversations(spaceId, text).then(
        (matches) => {
          if (current) setResult({ spaceId, text, matches, failure: null })
        },
        (error: unknown) => {
          if (current) setResult({ spaceId, text, matches: [], failure: errorMessage(error) })
        }
      )
    }, 200)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [spaceId, text])
  return result?.spaceId === spaceId && result?.text === text
    ? result
    : { matches: [], failure: null }
}
