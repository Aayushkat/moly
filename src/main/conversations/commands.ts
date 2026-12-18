import { z } from 'zod'
import { messageOf } from '../../shared/errors'
import { CommandUnavailable } from '../../shared/localized-error'
import { tEnglish } from '../../renderer/src/strings/t'
import { scopedSession, type MolylabMcp } from '../comms/molylab-mcp'
import type { StateStore } from '../store'
import { ConversationCursorError, type ConversationIndex } from './conversation-index'

export function registerConversationCommands(
  mcp: MolylabMcp,
  store: Pick<StateStore, 'get'>,
  index: Pick<ConversationIndex, 'search'> | undefined
): void {
  mcp.commands.add({
    name: 'search_conversations',
    access: 'read',
    area: 'sessions',
    forApps: true,
    available: () => index !== undefined,
    description: tEnglish('comms.searchConversations.description'),
    shape: {
      query: z.string().trim().min(1).max(2000),
      sessionId: z.string().optional(),
      order: z.enum(['relevant', 'newest']).default('relevant'),
      limit: z.number().int().min(1).max(50).default(20),
      cursor: z.string().max(2048).optional()
    },
    run: async (ctx, input) => {
      const state = store.get()
      if (input.sessionId !== undefined) scopedSession(state, ctx, input.sessionId)
      if (!index) throw new CommandUnavailable()
      try {
        const page = index.search(state, {
          spaceId: ctx.spaceId,
          text: input.query,
          sessionId: input.sessionId,
          order: input.order,
          limit: input.limit,
          cursor: input.cursor
        })
        return {
          ...page,
          matches: page.matches.map(({ segments, ...match }) => {
            const snippet = segments.map((segment) => segment.text).join('')
            return {
              ...match,
              snippet:
                snippet.length > 400
                  ? `${snippet.slice(0, 399).replace(/[\uD800-\uDBFF]$/u, '')}…`
                  : snippet
            }
          })
        }
      } catch (error) {
        if (error instanceof ConversationCursorError)
          throw new Error(tEnglish('comms.searchConversations.badCursor'), { cause: error })
        console.error('Searching conversations failed', messageOf(error))
        throw new Error(tEnglish('comms.searchConversations.failed'), { cause: error })
      }
    }
  })
}
