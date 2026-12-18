import { TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { OrchestratorSettings } from '../../../shared/orchestrator/state'
import type { AgentKind, InstalledPlugin, SkillsSnapshot, Space } from '../../../shared/types'
import { agentName, failure } from '../format'
import { reviewerGaps } from '../reviewer-skills'
import { t } from '../strings/t'

type WarningData = {
  snapshot: SkillsSnapshot
  plugins: InstalledPlugin[]
  spaceId: string
  configMode: Space['configMode']
}

export function ReviewerSkillWarning({
  projectId,
  space,
  agent,
  checks
}: {
  projectId: string
  space: Space
  agent: AgentKind
  checks: Pick<OrchestratorSettings, 'planChecks' | 'taskChecks'>
}): React.JSX.Element | null {
  const [data, setData] = useState<WarningData | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    let revision = 0
    const load = async (): Promise<void> => {
      const current = ++revision
      const publish = (snapshot: SkillsSnapshot, plugins: InstalledPlugin[]): void => {
        if (!active || current !== revision) return
        setData({ snapshot, plugins, spaceId: space.id, configMode: space.configMode })
        setError(null)
      }
      const readPlugins = (): Promise<InstalledPlugin[]> =>
        window.moly.listPlugins(space.configMode === 'own' ? space.id : undefined)
      try {
        const [cached, plugins] = await Promise.all([window.moly.readSkillsCache(), readPlugins()])
        if (!active || current !== revision) return
        if (cached) publish(cached, plugins)
        const [fresh, freshPlugins] = await Promise.all([
          window.moly.refreshSkills(),
          readPlugins()
        ])
        publish(fresh, freshPlugins)
      } catch (error) {
        if (active && current === revision) setError(failure(error, t('skills.loadFailed')))
      }
    }
    void load()
    const unsubscribe = window.moly.onEvent((event) => {
      if (event.type === 'skill-updates') void load()
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [space.id, space.configMode])
  if (error) {
    return (
      <p role="alert" className="text-xs text-st-error">
        {error}
      </p>
    )
  }
  if (!data || data.spaceId !== space.id || data.configMode !== space.configMode) return null
  const gaps = reviewerGaps({
    skills: {
      ...data.snapshot,
      plugins: space.configMode === 'shared' ? data.plugins : [],
      setPlugins: space.configMode === 'own' ? { [space.id]: data.plugins } : {}
    },
    flows: data.snapshot.skillFlows,
    checks,
    agent,
    space,
    projectId
  })
  if (gaps.length === 0) return null
  return (
    <div role="status" className="grid gap-1 text-xs text-st-wait-ink">
      {gaps.map((skill) => (
        <p key={skill} className="flex items-start gap-1.5">
          <TriangleAlert className="lucide mt-0.5 size-3 shrink-0" aria-hidden="true" />
          <span>
            {t('orchestrator.whoReviews.missingSkill', { agent: agentName(agent), skill })}
          </span>
        </p>
      ))}
    </div>
  )
}
