import { useState } from 'react'
import { Cloud } from 'lucide-react'
import { plural, t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { useAction, useLoaded } from './hooks'
import { checkTime } from './check-time'

export function BackupView({ refresh }: { refresh(): Promise<void> }): React.JSX.Element {
  const loaded = useLoaded(
    () => window.moly.readSkillBackup(),
    [],
    'skillBackup.failed',
    (event, { reload }) => {
      if (event.type === 'skill-updates') reload()
    }
  )
  const data = loaded.value
  const [remote, setRemote] = useState('')
  const [editingRemote, setEditingRemote] = useState(false)
  const action = useAction()
  const { busy } = action
  const error = action.error ?? loaded.error
  const [notice, setNotice] = useState<string | null>(null)
  async function act(work: () => Promise<void>): Promise<void> {
    setNotice(null)
    await action.run(async () => {
      await work()
      await refresh()
    }, 'skillBackup.failed')
    loaded.reload()
  }
  return (
    <>
      <div className="skills-head skill-backup-title">
        <h2>
          <Cloud className="inline" aria-hidden="true" />
          {t('skillBackup.title')}
        </h2>
        <p>{t('skillBackup.description')}</p>
      </div>
      {error && (
        <ErrorBanner
          message={error}
          onRetry={() => {
            action.setError(null)
            loaded.reload()
          }}
        />
      )}
      {data?.pushError && data.pushError !== error && (
        <p className="skills-note" role="alert">
          {data.pushError}
        </p>
      )}
      {data && data.excluded.length > 0 && (
        <p className="skills-note" role="alert">
          {t('skillBackup.excluded', { names: data.excluded.map((s) => s.name).join(', ') })}
        </p>
      )}
      {notice && (
        <p className="skills-note" role="status">
          {notice}
        </p>
      )}
      {!data && !error && <p role="status">{t('skills.loading')}</p>}
      {data && (
        <>
          <dl className="skill-backup-kv">
            <dt>{t('skillBackup.remote')}</dt>
            <dd>
              {data.remote && !editingRemote ? (
                <div className="skill-backup-remote">
                  <code>{data.remote}</code>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => {
                      setRemote(data.remote ?? '')
                      setEditingRemote(true)
                    }}
                  >
                    {t('skillBackup.changeRemote')}
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={(event) => {
                    event.preventDefault()
                    void act(async () => {
                      await window.moly.configureSkillBackup(remote.trim())
                      setEditingRemote(false)
                    })
                  }}
                >
                  <label className="sr-only" htmlFor="skill-backup-remote">
                    {t('skillBackup.remote')}
                  </label>
                  <input
                    id="skill-backup-remote"
                    className="input mono"
                    value={remote}
                    onChange={(event) => setRemote(event.target.value)}
                    aria-describedby="skill-backup-hint"
                    disabled={busy}
                    required
                  />
                  <button type="submit" className="btn" disabled={busy || !remote.trim()}>
                    {t('skillBackup.configure')}
                  </button>
                  <p id="skill-backup-hint">{t('skillBackup.remoteHint')}</p>
                </form>
              )}
            </dd>
            <dt>{t('skillBackup.lastBackup')}</dt>
            <dd>
              {data.lastBackup ? (
                <time dateTime={data.lastBackup}>{checkTime(data.lastBackup, new Date())}</time>
              ) : (
                t('skillBackup.never')
              )}
            </dd>
            <dt>{t('skillBackup.includes')}</dt>
            <dd>{t('skillBackup.includesDescription')}</dd>
          </dl>
          <button
            type="button"
            className="btn btn-lg btn-primary"
            disabled={busy || !data.remote}
            onClick={() =>
              void act(async () => {
                await window.moly.backUpSkills()
                setNotice(t('skillBackup.success'))
              })
            }
          >
            {t('skillBackup.now')}
          </button>
          <div className="skill-backup-heading">
            <h3>{t('skillBackup.history')}</h3>
            <p>{t('skillBackup.restoreHint')}</p>
          </div>
          {data.versions.length === 0 ? (
            <p className="skill-activity-empty" role="status">
              {t('skillBackup.empty')}
            </p>
          ) : (
            <div className="skills-table-scroll">
              <table
                className="skills-table skill-backup-history"
                aria-label={t('skillBackup.history')}
              >
                <tbody>
                  {data.versions.map((version, index) => (
                    <tr key={version.id}>
                      <th scope="row">
                        <time
                          dateTime={version.time}
                          title={new Date(version.time).toLocaleString()}
                        >
                          {checkTime(version.time, new Date())}
                        </time>
                      </th>
                      <td>{plural('skillBackup.count', version.count)}</td>
                      <td>{version.reason}</td>
                      <td>
                        {index === 0 ? (
                          <span className="skill-state current">{t('skillBackup.current')}</span>
                        ) : (
                          <button
                            type="button"
                            className="btn"
                            disabled={busy}
                            onClick={() =>
                              void act(async () => {
                                const result = await window.moly.restoreSkillBackup(version.id)
                                setNotice(
                                  [
                                    t('skillBackup.restoreResult', {
                                      time: checkTime(version.time, new Date())
                                    }),
                                    ...(result.kept.length
                                      ? [
                                          t('skillBackup.restoreKept', {
                                            names: result.kept.join(', ')
                                          })
                                        ]
                                      : []),
                                    ...(
                                      [
                                        ['refreshUpdated', result.updated],
                                        ['refreshEdited', result.edited.length],
                                        ['refreshFailed', result.failed.length]
                                      ] as const
                                    ).flatMap(([key, count]) =>
                                      count ? [plural(`skillBackup.${key}`, count)] : []
                                    )
                                  ].join(' ')
                                )
                              })
                            }
                          >
                            {t('skillBackup.restore')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  )
}
