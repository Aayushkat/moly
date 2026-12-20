import type { ChatItem, Session, LiveSessionActivity, ProviderRetry } from '../../shared/types'
import { textOf } from '../../shared/content'
import { agentName } from './format'
import { toolTitle, type ToolNames } from './tool-title'
import { toolResult } from './tool-result'
import { thoughtHeadline } from './thought-headline'
import { currentLanguage } from './strings/t'
import { t } from './strings/t'

export interface Activity {
  label: string
  itemId?: string
  thought?: string
  startedAt?: string
  retry?: { count?: string; title: string }
}

function retryLabel(kind: ProviderRetry['kind'], session: Session): string {
  switch (kind) {
    case 'rate_limited':
      return t('chat.retryRateLimited')
    case 'busy':
      return t('chat.retryBusy')
    case 'reconnecting':
      return t('chat.retryReconnecting', { agent: agentName(session.agent) })
  }
}

function retryActivity(retry: ProviderRetry, session: Session): Activity {
  const label = retryLabel(retry.kind, session)
  const count =
    retry.attempt !== undefined && retry.maxAttempts !== undefined
      ? t('chat.retryCount', { attempt: retry.attempt, max: retry.maxAttempts })
      : undefined
  return {
    label,
    startedAt: retry.since,
    retry: { count, title: count ? t('chat.retryTitle', { label, count }) : label }
  }
}

let previousThought = ''
let latestLabel: string | undefined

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
  if (activity.retry) return retryActivity(activity.retry, session)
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
      latestLabel = thoughtHeadline(thought)
    }
    const label = latestLabel
    if (label) return { label, thought, itemId: last.id }
  }
  return {
    label:
      last?.kind === 'agent'
        ? t('chat.liveWriting')
        : t('chat.liveThinking', { agent: agentName(session.agent) })
  }
}
