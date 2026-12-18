import type { ChatItem, Session, LiveSessionActivity } from '../../shared/types'
import { textOf } from '../../shared/content'
import { agentName } from './format'
import { toolTitle, type ToolNames } from './tool-title'
import { toolResult } from './tool-result'
import { currentLanguage } from './strings/t'
import { t } from './strings/t'

export interface Activity {
  label: string
  itemId?: string
  thought?: string
  startedAt?: string
}

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })
let previousThought = ''
let latestSentence: string | undefined

export function liveActivity(
  session: Session | undefined,
  items: ChatItem[],
  waiting: boolean,
  activity: LiveSessionActivity = {},
  names: ToolNames = { sessions: [], tasks: [] }
): Activity | null {
  if (!session || waiting || session.removing || session.supersededBy) return null
  if (activity.switchingAccount)
    return { label: t('chat.liveSwitching', { account: activity.switchingAccount }) }
  if (activity.startingSince)
    return {
      label:
        items.length > 0 || session.acpSessionId !== null
          ? t('chat.reconnecting')
          : t('chat.starting', { agent: agentName(session.agent) }),
      startedAt: activity.startingSince
    }
  if (session.status !== 'running') return null
  const last = items.findLast((item) => item.kind !== 'notice')
  if (last?.kind === 'turn-end')
    return { label: t('chat.liveThinking', { agent: agentName(session.agent) }) }
  const turn = last?.turnId
  const current = items.filter((item) => item.turnId === turn)
  if (current.some((item) => item.kind === 'user' && item.origin === 'compact'))
    return { label: t('chat.liveCompacting') }
  const tool = current.findLast(
    (item) => item.kind === 'tool' && (item.status === 'in_progress' || item.status === 'pending')
  )
  if (tool?.kind === 'tool') {
    const title = toolTitle(
      { ...tool, result: toolResult(tool.content, tool.output, tool.media).text },
      { ...names, language: currentLanguage() }
    )
    const named = /^(?:mcp__|mcp\.)/.test(title.rawName)
    const label = [title.lead, title.detail].filter(Boolean).join(title.separator)
    return {
      label: named ? label : t('chat.liveTool', { title: tool.title }),
      itemId: tool.id,
      startedAt: tool.startedAt
    }
  }
  if (last?.kind === 'thought') {
    const thought = textOf(last.content).trim()
    if (thought !== previousThought) {
      previousThought = thought
      latestSentence = [...segmenter.segment(thought)].at(-1)?.segment.trim().replace(/\s+/g, ' ')
    }
    const label = latestSentence
    if (label) return { label, thought, itemId: last.id }
  }
  return {
    label:
      last?.kind === 'agent'
        ? t('chat.liveWriting')
        : t('chat.liveThinking', { agent: agentName(session.agent) })
  }
}
