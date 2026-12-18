import { useEffect, useState } from 'react'
import type { CommandCountRow } from '../../../../shared/types'
import { failure } from '../../format'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'

const columns = [
  'plain',
  'orchestrator',
  'planner',
  'checker',
  'errors',
  'refusals',
  'toolUnavailable'
] as const

type Loaded = { rows: CommandCountRow[] } | { error: string } | null

export function CommandCounts(): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>(null)
  useEffect(() => {
    let current = true
    window.moly.readCommandCounts().then(
      (rows) => current && setLoaded({ rows }),
      (error: unknown) => {
        if (current) {
          setLoaded({
            error: failure(error, t('diagnostics.commands.failed'))
          })
        }
      }
    )
    return () => {
      current = false
    }
  }, [])

  return (
    <section className="min-w-0 px-3.5 py-2.5 text-[13px]">
      <h3 className="mb-2 font-medium">{t('diagnostics.commands.title')}</h3>
      {loaded === null && (
        <p role="status" className="text-muted">
          {t('diagnostics.commands.loading')}
        </p>
      )}
      {loaded && 'error' in loaded && <ErrorBanner message={loaded.error} />}
      {loaded &&
        'rows' in loaded &&
        (loaded.rows.length === 0 ? (
          <p className="text-muted">{t('diagnostics.commands.none')}</p>
        ) : (
          <div
            className="max-h-72 overflow-auto"
            tabIndex={0}
            role="region"
            aria-label={t('diagnostics.commands.title')}
          >
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-bg">
                <tr>
                  <th scope="col" className="p-2 text-left">
                    {t('diagnostics.commands.command')}
                  </th>
                  {columns.map((column) => (
                    <th key={column} scope="col" className="p-2 text-right">
                      {t(`diagnostics.commands.${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loaded.rows.map((row) => (
                  <tr key={row.command} className="border-t border-line">
                    <th scope="row" className="p-2 text-left font-normal [overflow-wrap:anywhere]">
                      {row.command}
                    </th>
                    {columns.map((column) => (
                      <td key={column} className="num p-2 text-right">
                        {row[column]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  )
}
