import { ExternalLink } from 'lucide-react'
import type { Session, Space } from '../../../shared/types'
import { agentName, limitHitWindow, resetTime } from '../format'
import { CLAUDE_USAGE_URL } from '../limits'
import { handOff, run } from '../store'
import { t } from '../strings/t'
import { HandoffControl } from './HandoffControl'
import { SwitchingToggle } from './SwitchingToggle'
import { AccountsLink, SwitchAccountMenu } from './AccountSwitch'
import { StatusGlyph } from './StatusGlyph'

export function LimitCard({
  session,
  space
}: {
  session: Session
  space: Space
}): React.JSX.Element | null {
  const hit = session.limitHit
  if (!hit) return null
  const [before, after] = t('limits.hit', {
    agent: agentName(session.agent),
    window: limitHitWindow(hit),
    time: '\0'
  }).split('\0')
  return (
    <section aria-label={t('limits.reached')} className="card grid gap-2 p-3">
      <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
        <StatusGlyph state="paused" />
        <span>
          {before}
          <span className="num">{resetTime(hit.resetsAt)}</span>
          {hit.estimated && t('limits.estimated')}
          {after}
        </span>
      </h3>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn"
          onClick={() => run(window.moly.resumeNow(session.id), session.id)}
        >
          {t('limits.continue')}
        </button>
        {session.agent !== 'grok' && (
          <SwitchAccountMenu session={session} space={space} className="btn">
            {t('limits.switch')}
          </SwitchAccountMenu>
        )}
        <HandoffControl
          session={session}
          className="btn"
          onPick={(vendor) => run(handOff(session, vendor), session.id)}
        />
      </div>
      {session.agent !== 'grok' && (
        <AccountsLink
          session={session}
          space={space}
          className="justify-self-start text-xs text-muted"
        />
      )}
      {session.agent === 'claude' && (
        <button
          type="button"
          className="inline-flex items-center gap-1 justify-self-start text-xs text-muted"
          onClick={() => run(window.moly.openExternal(CLAUDE_USAGE_URL), session.id)}
        >
          <ExternalLink className="lucide size-3" />
          {t('limits.openClaudeUsage')}
        </button>
      )}
      <SwitchingToggle sessionId={session.id} />
    </section>
  )
}
