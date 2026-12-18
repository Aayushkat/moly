import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import { scopeKey, type SkillsTarget } from '../../../../shared/types'
import { NEW_SKILLS_SECTION, openSkillsPage } from '../../store'
import { plural, t } from '../../strings/t'
import { AdoptAllDialog } from './AdoptAllDialog'
import { planAdoptAll } from './adopt-all'

const DISMISSED = 'moly.skills.notManagedDismissed'

export function NewSkillsBanner({
  targets,
  library,
  everywhere,
  refresh
}: {
  targets: readonly SkillsTarget[]
  library: ReadonlySet<string>
  everywhere: readonly SkillsTarget[]
  refresh: () => Promise<void>
}): React.JSX.Element | null {
  const [dismissed, setDismissed] = useState(() => Number(localStorage.getItem(DISMISSED) ?? 0))
  const [managing, setManaging] = useState(false)
  const { add } = planAdoptAll(targets, library, everywhere)
  const count = add.length
  return (
    <>
      {count > dismissed && (
        <div className="skills-note skills-note-info">
          <Sparkles aria-hidden="true" />
          <div>
            <b>
              {count === 1
                ? t('skills.newSkill', { name: add[0].skill.name })
                : plural('skills.newSkills', count)}
            </b>
          </div>
          {count > 1 && (
            <button
              type="button"
              className="skills-overview-link"
              onClick={() => openSkillsPage(scopeKey({ kind: 'base' }), NEW_SKILLS_SECTION)}
            >
              {t('skills.seeThem')}
            </button>
          )}
          <button
            type="button"
            className="btn btn-lg btn-primary"
            onClick={() => setManaging(true)}
          >
            {t(count === 1 ? 'skills.addToMoly' : 'skills.addAllToMoly')}
          </button>
          <button
            type="button"
            className="btn btn-lg btn-ghost"
            onClick={() => {
              localStorage.setItem(DISMISSED, String(count))
              setDismissed(count)
            }}
          >
            {t('skills.later')}
          </button>
        </div>
      )}
      {managing && (
        <AdoptAllDialog
          targets={targets}
          library={library}
          everywhere={everywhere}
          close={() => setManaging(false)}
          refresh={refresh}
        />
      )}
    </>
  )
}
