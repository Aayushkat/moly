import { Fragment, useState } from 'react'
import { AlertTriangle, Check, RefreshCw } from 'lucide-react'
import {
  SKILL_UPDATE_MODES,
  SKILL_CHECK_INTERVAL_MS,
  type SkillRefreshResult,
  type SkillUpdatesSnapshot,
  type SkillsSnapshot
} from '../../../../shared/types'
import { plural, t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { PlacementDecision } from './PlacementDecision'
import { usePlacement } from './use-placement'
import { lines } from './line-diff'
import { useAction } from './hooks'
import { checkTime } from './check-time'

const MODE_LABEL = {
  off: 'skills.modeOff',
  notify: 'skills.modeNotify',
  auto: 'skills.modeAuto'
} as const

export function UpdatesView({
  data,
  updates,
  refresh
}: {
  data: SkillsSnapshot
  updates: SkillUpdatesSnapshot
  refresh: () => Promise<void>
}): React.JSX.Element {
  const placement = usePlacement(refresh)
  const decision = placement.decision
  const { busy, error, run } = useAction()
  const [lastUpdate, setLastUpdate] = useState<{ name: string; result: SkillRefreshResult } | null>(
    null
  )
  const [diff, setDiff] = useState<string | null>(null)
  function act(work: () => Promise<unknown>): Promise<void> {
    return run(async () => {
      await work()
      await refresh()
    }, 'skills.updatesFailed')
  }
  function check(): Promise<void> {
    setLastUpdate(null)
    return act(() => window.moly.checkSkillUpdates())
  }
  function update(name: string): Promise<void> {
    return act(async () => setLastUpdate({ name, result: await window.moly.updateSkill(name) }))
  }
  const placements = data.scopes.flatMap((scope) =>
    scope.targets.flatMap((target) =>
      Object.entries(target.states).map(([name, state]) => ({
        name,
        state,
        target,
        scope: scope.label
      }))
    )
  )
  const edited = placements.filter((item) => item.state === 'edited')
  const outdated = placements.filter((item) => item.state === 'outdated')
  const disabled = busy || updates.checking || placement.busy
  const sources = new Map(
    data.skills.map((skill) => [
      skill.name,
      skill.source.kind === 'folder' ? skill.source.path : ''
    ])
  )
  const now = new Date()
  const schedule = [t(updates.mode === 'off' ? 'skills.checksOff' : 'skills.checksDaily')]
  if (updates.lastCheck) {
    schedule.push(t('skills.lastCheck', { time: checkTime(updates.lastCheck, now) }))
    if (updates.mode !== 'off')
      schedule.push(
        t('skills.nextCheck', {
          time: checkTime(
            new Date(new Date(updates.lastCheck).getTime() + SKILL_CHECK_INTERVAL_MS).toISOString(),
            now
          )
        })
      )
  }
  const editedCount = lastUpdate ? lastUpdate.result.edited.length : edited.length
  const report = lastUpdate
    ? t('skills.manualUpdated', {
        name: lastUpdate.name,
        copies: plural('skills.refreshedCopies', lastUpdate.result.updated)
      })
    : updates.autoUpdated.length > 0
      ? plural('skills.autoUpdated', updates.autoUpdated.length)
      : null
  const status =
    report && report + (editedCount > 0 ? plural('skills.editedDecision', editedCount) : '')
  return (
    <>
      <header className="skills-head skills-library-head">
        <div>
          <h2>{t('skills.updates')}</h2>
          <p>{t('skills.updatesIntro')}</p>
        </div>
        <button
          type="button"
          className="btn btn-lg"
          disabled={disabled}
          onClick={() => void check()}
        >
          <RefreshCw size={14} />
          {t(updates.checking ? 'skills.checking' : 'skills.checkNow')}
        </button>
      </header>
      <div className="skills-update-settings">
        <span>{t('skills.afterCheck')}</span>
        <div className="seg" role="group" aria-label={t('skills.afterCheck')}>
          {SKILL_UPDATE_MODES.map((mode) => (
            <button
              type="button"
              key={mode}
              disabled={disabled}
              aria-pressed={updates.mode === mode}
              onClick={() => void act(() => window.moly.setSkillUpdateMode(mode))}
            >
              {t(MODE_LABEL[mode])}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted">{schedule.join(' · ')}</p>
        {updates.mode === 'auto' && (
          <div className="skills-note skills-update-warning" role="note">
            <AlertTriangle size={16} />
            <p>{t('skills.autoWarning')}</p>
          </div>
        )}
      </div>
      {error && <ErrorBanner message={error} />}
      {placement.error && !decision && <ErrorBanner message={placement.error} />}
      {placement.notice && (
        <p role="status" className="skills-note">
          {placement.notice}
        </p>
      )}
      {updates.errors.map((item, index) => (
        <ErrorBanner
          key={`${item.name}:${index}`}
          message={`${item.name ? item.name + ': ' : ''}${item.message}`}
        />
      ))}
      {status && (
        <p role="status" className="skills-note">
          {status}
        </p>
      )}
      {!updates.lastCheck && !updates.updates.length && (
        <p className="skills-empty">{t('skills.notChecked')}</p>
      )}
      {updates.lastCheck &&
        !updates.updates.length &&
        !updates.errors.length &&
        !outdated.length &&
        !edited.length &&
        !Object.values(updates.results).some((result) => result.failed.length) && (
          <p className="skills-empty">
            <span className="skills-up-to-date">
              <Check size={14} />
              {t('skills.upToDate')}
            </span>
          </p>
        )}
      {(['git', 'folder'] as const).map((kind) => {
        const items = updates.updates.filter((item) => item.kind === kind)
        return (
          items.length > 0 && (
            <section className="skills-update-section" key={kind}>
              <header className="skills-update-heading">
                <h3>{t(kind === 'git' ? 'skills.upstream' : 'skills.folderChanged')}</h3>
              </header>
              <div className="skills-update-table">
                {items.map((item) => {
                  const diffLines = kind === 'git' && diff === item.name ? lines(item) : []
                  return (
                    <Fragment key={item.name}>
                      <div className="skills-update-row">
                        <div>
                          <b>{item.name}</b>
                          {kind === 'folder' && (
                            <p className="truncate">{t('skills.folderChangedHint')}</p>
                          )}
                        </div>
                        <code className="text-xs text-muted truncate">
                          {kind === 'folder'
                            ? sources.get(item.name)
                            : t('skills.versionChange', {
                                from: item.oldVersion.slice(0, 7),
                                to: item.newVersion.slice(0, 7)
                              })}
                        </code>
                        <div className="flex gap-2">
                          {kind === 'git' && (
                            <button
                              type="button"
                              className="btn"
                              aria-label={t('skills.updateAction', {
                                action: t('skills.changes'),
                                name: item.name
                              })}
                              aria-expanded={diff === item.name}
                              aria-controls={
                                diff === item.name ? 'skill-update-preview' : undefined
                              }
                              onClick={() => setDiff(diff === item.name ? null : item.name)}
                            >
                              {t('skills.changes')}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={disabled}
                            aria-label={t('skills.updateAction', {
                              action: t(kind === 'git' ? 'skills.update' : 'skills.reimport'),
                              name: item.name
                            })}
                            onClick={() => void update(item.name)}
                          >
                            {t(kind === 'git' ? 'skills.update' : 'skills.reimport')}
                          </button>
                        </div>
                      </div>
                      {kind === 'git' && diff === item.name && (
                        <section
                          id="skill-update-preview"
                          className="skills-update-diff"
                          aria-label={t('skills.updateDiff', { name: item.name })}
                        >
                          <div className="flex items-center justify-between">
                            <h3>{t('skills.updateDiff', { name: item.name })}</h3>
                            <button type="button" className="btn" onClick={() => setDiff(null)}>
                              {t('skills.close')}
                            </button>
                          </div>
                          {diffLines.length === 0 ? (
                            <p>{t('skills.noMarkdownChanges')}</p>
                          ) : (
                            <pre className="diff-lines">
                              {diffLines.map((line, index) => (
                                <div className={line.kind} key={index}>
                                  {line.text}
                                </div>
                              ))}
                            </pre>
                          )}
                        </section>
                      )}
                    </Fragment>
                  )
                })}
              </div>
            </section>
          )
        )
      })}
      {edited.length > 0 && (
        <section className="skills-update-section">
          <header className="skills-update-heading">
            <h3>{t('skills.editedCopies')}</h3>
            <p>{t('skills.editedCopiesHint')}</p>
          </header>
          <div className="skills-update-table">
            {edited.map((item) => (
              <div
                className="skills-update-row skills-update-row-simple"
                key={`${item.target.id}:${item.name}`}
              >
                <div>
                  <b>{item.name}</b>
                  <p className="text-xs text-muted truncate">
                    {item.scope} · {t(`vendor.${item.target.vendor}`)}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn"
                  disabled={disabled}
                  aria-label={t('skills.updatePlacementAction', {
                    action: t('skills.review'),
                    name: item.name,
                    scope: item.scope,
                    vendor: t(`vendor.${item.target.vendor}`)
                  })}
                  onClick={() =>
                    void placement.change(item.name, item.target, item.scope, {
                      removeOnly: !data.skills.some(
                        (skill) => skill.name === item.name && !skill.error
                      )
                    })
                  }
                >
                  {t('skills.review')}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      {(outdated.length > 0 ||
        Object.values(updates.results).some((result) => result.failed.length > 0)) && (
        <section className="skills-update-section">
          <header className="skills-update-heading">
            <h3>{t('skills.outdatedCopies')}</h3>
          </header>
          <div className="skills-update-table">
            {Object.entries(updates.results).flatMap(([name, result]) =>
              result.failed.map((item) => (
                <div
                  className="skills-update-row skills-update-row-simple"
                  key={`${name}:${item.path}`}
                >
                  <div>
                    <b>{name}</b>
                    <p className="text-xs text-muted truncate">{item.path}</p>
                    <ErrorBanner message={item.message} />
                  </div>
                  <button
                    type="button"
                    className="btn"
                    disabled={disabled}
                    aria-label={t('skills.updateAction', {
                      action: t('skills.retry'),
                      name: `${name} · ${item.path}`
                    })}
                    onClick={() => void update(name)}
                  >
                    {t('skills.retry')}
                  </button>
                </div>
              ))
            )}
            {outdated
              .filter(
                (item) =>
                  !updates.results[item.name]?.failed.some(
                    (failed) => failed.path === `${item.target.skillsDir}/${item.name}`
                  )
              )
              .map((item) => (
                <div
                  className="skills-update-row skills-update-row-simple"
                  key={`${item.target.id}:${item.name}`}
                >
                  <div>
                    <b>{item.name}</b>
                    <p className="text-xs text-muted truncate">
                      {item.scope} · {t(`vendor.${item.target.vendor}`)}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    disabled={disabled}
                    aria-label={t('skills.updatePlacementAction', {
                      action: t('skills.retry'),
                      name: item.name,
                      scope: item.scope,
                      vendor: t(`vendor.${item.target.vendor}`)
                    })}
                    onClick={() => void update(item.name)}
                  >
                    {t('skills.retry')}
                  </button>
                </div>
              ))}
          </div>
        </section>
      )}
      <PlacementDecision placement={placement} />
    </>
  )
}
