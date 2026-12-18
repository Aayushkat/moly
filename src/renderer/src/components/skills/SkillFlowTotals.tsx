import { useEffect, useState } from 'react'
import type { SkillFlowTotals as Totals } from '../../../../shared/types'
import { failure } from '../../format'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'

type Loaded = { totals: Totals[] } | { error: string } | null

export function SkillFlowTotals({ skills }: { skills: string[] }): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>(null)
  useEffect(() => {
    let current = true
    window.moly
      .readSkillFlowTotals()
      .then((totals) => current && setLoaded({ totals }))
      .catch((error: unknown) => {
        if (current) setLoaded({ error: failure(error, t('skillFlows.usage.failed')) })
      })
    return () => {
      current = false
    }
  }, [])
  const rows =
    loaded && 'totals' in loaded
      ? skills.flatMap((skill) => loaded.totals.find((row) => row.skill === skill) ?? [])
      : []
  return (
    <>
      <h3 className="preset-section-title">
        {t('skillFlows.usage.title')}
        <span className="flow-usage-period"> · {t('skillFlows.usage.period')}</span>
      </h3>
      {loaded && 'error' in loaded && <ErrorBanner message={loaded.error} />}
      {loaded && 'totals' in loaded && rows.length === 0 && (
        <p className="text-muted">{t('skillFlows.usage.none')}</p>
      )}
      {rows.length > 0 && (
        <div className="skills-table-scroll">
          <table className="skills-table flow-usage">
            <thead>
              <tr>
                <th scope="col">{t('skillFlows.usage.skill')}</th>
                <th scope="col">{t('skillFlows.usage.items')}</th>
                <th scope="col">{t('skillFlows.usage.remarks')}</th>
                <th scope="col">{t('skillFlows.usage.fixed')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.skill}>
                  <td>
                    <b>{row.skill}</b>
                  </td>
                  <td className="num">{row.items}</td>
                  <td className="num">{row.remarks}</td>
                  <td>
                    <ShareFixed row={row} />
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

function ShareFixed({ row }: { row: Totals }): React.JSX.Element {
  const decided = row.fixed + row.declined
  if (decided === 0) return <span className="text-muted">{t('skillFlows.usage.noShare')}</span>
  const percent = Math.round((row.fixed / decided) * 100)
  return (
    <span title={t('skillFlows.usage.share', { percent })}>
      <span className="flow-usage-track" aria-hidden="true">
        <i style={{ width: `${percent}%` }} />
      </span>
      <span className="num">{t('skillFlows.usage.percent', { percent })}</span>
    </span>
  )
}
