import { List } from 'lucide-react'
import type { SkillActivity } from '../../../../shared/types'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { AgentLogo } from '../AgentLogo'
import { useLoaded } from './hooks'
import { checkTime } from './check-time'
import { useMoly } from '../../store'

const LIMIT = 200

function named<T extends { id: string }, K extends keyof T>(
  list: T[] | undefined,
  id: string | null,
  key: K
): T[K] | undefined {
  return list?.find((item) => item.id === id)?.[key]
}

function placed(key: 'skills.activityOn' | 'skills.activityOff', entry: SkillActivity): string {
  const action = t(key)
  return entry.place
    ? t('skills.activityPlaced', {
        action,
        place: entry.place.label,
        agent: t(`vendor.${entry.place.agent}`)
      })
    : action
}

function changeLabel(entry: SkillActivity): string {
  switch (entry.action) {
    case 'added':
      return t('skills.activityAdded')
    case 'updated':
      return t(
        entry.actor === 'auto-update' ? 'skills.activityAutoUpdated' : 'skills.activityUpdated'
      )
    case 'turned-on':
      return placed('skills.activityOn', entry)
    case 'turned-off':
      return placed('skills.activityOff', entry)
    case 'removed':
      return t('skills.activityRemoved')
    case 'moved':
      return t('skills.activityMoved')
  }
}

function Actor({ actor }: { actor: SkillActivity['actor'] }): React.JSX.Element {
  const state = useMoly((store) => store.state)
  if (typeof actor === 'string')
    return <>{t(actor === 'user' ? 'skills.activityUser' : 'skills.activityMoly')}</>
  const space = named(state?.spaces, actor.spaceId, 'name') ?? actor.spaceId
  const project = named(state?.projects, actor.projectId, 'name') ?? actor.projectId
  const task = named(state?.tasks, actor.taskId, 'title') ?? actor.taskId
  const scope = [space, project, task, actor.sessionId].filter(Boolean).join(' / ')
  const label = [project, task].filter(Boolean).join(' / ') || actor.sessionId
  return (
    <span className="skill-activity-session" title={scope}>
      <AgentLogo agent={actor.agent} />
      <span className="truncate">
        {t(`vendor.${actor.agent}`)} · {label}
      </span>
    </span>
  )
}

export function ActivityView({ name }: { name?: string }): React.JSX.Element {
  const {
    value: entries,
    error,
    reload
  } = useLoaded(
    async () => (await window.moly.readSkillActivity(name)).slice(0, LIMIT),
    [name],
    'skills.activityReadFailed',
    (event, { reload }) => {
      if (event.type === 'skill-updates') reload()
    }
  )
  return (
    <>
      {!name && (
        <div className="skills-head">
          <h2>
            <List className="inline" aria-hidden="true" />
            {t('skills.activity')}
          </h2>
          <p>{t('skills.activityDescription')}</p>
        </div>
      )}
      {error && <ErrorBanner message={error} onRetry={reload} />}
      {!entries && !error && <p role="status">{t('skills.loading')}</p>}
      {entries?.length === 0 && (
        <p role="status" className="skill-activity-empty">
          {t('skills.activityEmpty')}
        </p>
      )}
      {entries && entries.length > 0 && (
        <div className="skills-table-scroll">
          <table
            className={`skills-table skill-activity ${name ? 'is-detail' : ''}`}
            aria-label={t('skills.activity')}
          >
            <colgroup>
              <col className="skill-activity-time-column" />
              {!name && <col className="skill-activity-skill-column" />}
              <col />
              {!name && <col className="skill-activity-who-column" />}
            </colgroup>
            <thead className="sr-only">
              <tr>
                <th>{t('skills.activityTime')}</th>
                {!name && <th>{t('skills.activitySkill')}</th>}
                <th>{t('skills.activityChange')}</th>
                {!name && <th>{t('skills.activityWho')}</th>}
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, index) => (
                <tr key={index}>
                  <td>
                    <time dateTime={entry.time} title={new Date(entry.time).toLocaleString()}>
                      {checkTime(entry.time, new Date())}
                    </time>
                  </td>
                  {!name && (
                    <th scope="row" title={entry.skill}>
                      {entry.skill}
                    </th>
                  )}
                  <td>
                    <span className="skill-activity-change">{changeLabel(entry)}</span>
                    {name && (
                      <div className="skill-activity-actor">
                        <Actor actor={entry.actor} />
                      </div>
                    )}
                  </td>
                  {!name && (
                    <td className="skill-activity-actor">
                      <Actor actor={entry.actor} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
