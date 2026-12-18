import claude from '@lobehub/icons-static-svg/icons/claude.svg'
import codex from '@lobehub/icons-static-svg/icons/codex.svg'
import grok from '@lobehub/icons-static-svg/icons/grok.svg'
import type { AgentKind } from '../../../shared/types'
import { agentName } from '../format'

const LOGOS: Record<AgentKind, string> = { claude, codex, grok }

// Drawn as a mask so the mark takes the text colour in both themes.
export function AgentLogo({
  agent,
  title = agentName(agent),
  decorative = false
}: {
  agent: AgentKind
  title?: string | null
  decorative?: boolean
}): React.JSX.Element {
  return (
    <span
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : agentName(agent)}
      aria-hidden={decorative || undefined}
      title={title ?? undefined}
      className="agent-logo"
      style={{ maskImage: `url("${LOGOS[agent]}")` }}
    />
  )
}
