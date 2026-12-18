import { ListChecks, Plus } from 'lucide-react'
import type { SkillFlow } from '../../../../shared/types'
import { openSkillsPage } from '../../store'
import { plural, t } from '../../strings/t'

export function SkillFlowsView({
  flows,
  newFlow
}: {
  flows: SkillFlow[]
  newFlow: () => void
}): React.JSX.Element {
  return (
    <>
      <header className="skills-head skills-library-head">
        <div>
          <h2>{t('skillFlows.title')}</h2>
          <p>{t('skillFlows.intro')}</p>
        </div>
        <button type="button" className="btn btn-lg" onClick={newFlow}>
          <Plus aria-hidden="true" />
          {t('skillFlows.new')}
        </button>
      </header>
      {flows.length === 0 ? (
        <p className="skills-empty">{t('skillFlows.empty')}</p>
      ) : (
        <div className="skills-table-scroll">
          <table className="skills-table">
            <tbody>
              {flows.map((flow) => (
                <tr key={flow.id}>
                  <td>
                    <ListChecks aria-hidden="true" className="lucide size-3.5" />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="truncate text-left font-semibold"
                      onClick={() => openSkillsPage(`flow:${flow.id}`)}
                    >
                      {flow.name}
                    </button>
                    <p className="truncate">{flow.skills.join(' → ')}</p>
                  </td>
                  <td className="num whitespace-nowrap text-muted">
                    {plural('skillFlows.count', flow.skills.length)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
