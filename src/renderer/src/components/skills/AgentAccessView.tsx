import { Bot, Check } from 'lucide-react'
import { SKILL_AGENT_ACCESS, type SkillAgentAccess } from '../../../../shared/types'
import { useMoly } from '../../store'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { useAction } from './hooks'

export function AgentAccessView(): React.JSX.Element {
  const mode = useMoly((store) => store.state?.settings.skillAgentAccess ?? 'ask')
  const { busy, error, run } = useAction()
  function change(value: SkillAgentAccess): Promise<void> {
    return run(async () => {
      useMoly.setState({ state: await window.moly.updateSettings({ skillAgentAccess: value }) })
    }, 'skillAccess.failed')
  }
  return (
    <>
      <div className="skills-head">
        <div>
          <h2>
            <Bot className="inline" aria-hidden="true" />
            {t('skillAccess.title')}
          </h2>
          <p>{t('skillAccess.description')}</p>
        </div>
      </div>
      {error && <ErrorBanner message={error} />}
      <div className="skills-update-table" role="radiogroup" aria-label={t('skillAccess.title')}>
        {SKILL_AGENT_ACCESS.map((value) => (
          <label key={value} className="skill-access-choice">
            <input
              type="radio"
              name="skill-agent-access"
              className="sr-only"
              checked={mode === value}
              disabled={busy}
              onChange={() => void change(value)}
            />
            <span
              className={`skill-access-radio ${mode === value ? 'is-selected' : ''}`}
              aria-hidden="true"
            >
              {mode === value && <Check />}
            </span>
            <span>
              <b>{t(`skillAccess.${value}`)}</b>
              <span>{t(`skillAccess.${value}Description`)}</span>
            </span>
          </label>
        ))}
      </div>
      <h3 className="preset-section-title">{t('skillAccess.tools')}</h3>
      <div className="skills-update-table">
        {(
          [
            ['list_skills', 'list', 'read'],
            ['skill_status', 'status', 'read'],
            ['request_skill', 'request', 'ask']
          ] as const
        ).map(([name, description, access]) => (
          <div key={name} className="skill-access-tool">
            <code>{name}</code>
            <span>{t(`skillAccess.${description}`)}</span>
            <span className={`preset-state ${access === 'ask' ? 'edited' : 'foreign'}`}>
              {t(`skillAccess.${access}`)}
            </span>
          </div>
        ))}
      </div>
    </>
  )
}
