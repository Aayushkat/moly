import { Cloud, Laptop } from 'lucide-react'
import type { WorkDestination } from '../../../shared/orchestrator/destination'
import type { Project } from '../../../shared/types'
import { openSettings, run, useMoly } from '../store'
import { t } from '../strings/t'
import { Section } from './Section'
import { SettingRow } from './SettingRows'
import { useWorkDestination } from './work-destination'

const LEAD_ICONS = { thisMac: Laptop, github: Laptop, githubEachTask: Cloud } as const

type Lead = keyof typeof LEAD_ICONS

export function WhereWorkGoes({
  projectId,
  sendEachTask,
  onSendEachTask
}: {
  projectId: string
  sendEachTask: boolean
  onSendEachTask: (sendEachTask: boolean) => void
}): React.JSX.Element {
  const project = useMoly((store) => store.state?.projects.find(({ id }) => id === projectId))
  const loaded = useWorkDestination(projectId)
  const where = loaded.value
  const lead: Lead =
    where?.kind !== 'github' ? 'thisMac' : sendEachTask ? 'githubEachTask' : 'github'
  const LeadIcon = LEAD_ICONS[lead]
  return (
    <Section title={t('orchestrator.whereWorkGoes.title')}>
      {loaded.error && (
        <p role="alert" className="text-xs text-st-error">
          {loaded.error}
        </p>
      )}
      {where && (
        <div className="grid w-full gap-3 rounded-[9px] border border-line px-3.5 py-3">
          <p className="flex items-start gap-2.5 text-[13px] font-medium">
            <span className="grid size-[22px] flex-none place-items-center rounded-md bg-bg-well">
              <LeadIcon className="lucide size-3.5" aria-hidden="true" />
            </span>
            {t(`orchestrator.whereWorkGoes.${lead}`)}
          </p>
          <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-2.5 gap-y-1 text-[12.5px]">
            <dt className="text-muted">{t('orchestrator.whereWorkGoes.folder')}</dt>
            <dd className="truncate text-fg-2">{where.folder}</dd>
            {where.kind !== 'this-mac' && <GithubRows where={where} />}
          </dl>
          {lead === 'github' && (
            <p className="rounded-[7px] bg-bg-well px-2.5 py-2 text-xs text-fg-2">
              {t('orchestrator.whereWorkGoes.askInChat')}{' '}
              <q className="font-medium">{t('orchestrator.whereWorkGoes.askInChatRequest')}</q>
            </p>
          )}
          {where.kind === 'github-not-connected' && project && <Connect project={project} />}
          {where.kind === 'github' && (
            <div className="border-t border-line pt-1.5">
              <SettingRow
                title={t('orchestrator.whereWorkGoes.sendEachTask')}
                line={t(
                  `orchestrator.whereWorkGoes.sendEachTaskLine.${sendEachTask ? 'on' : 'off'}`
                )}
                control={
                  <button
                    type="button"
                    role="switch"
                    className="toggle mt-0.5"
                    aria-label={t('orchestrator.whereWorkGoes.sendEachTask')}
                    aria-checked={sendEachTask}
                    onClick={() => onSendEachTask(!sendEachTask)}
                  />
                }
              />
            </div>
          )}
          <p className="text-[11.5px] text-muted">{t('orchestrator.whereWorkGoes.explain')}</p>
        </div>
      )}
    </Section>
  )
}

function GithubRows({
  where
}: {
  where: Exclude<WorkDestination, { kind: 'this-mac' }>
}): React.JSX.Element {
  if (where.kind === 'github-not-connected')
    return (
      <>
        <dt className="text-muted">{t('orchestrator.whereWorkGoes.repo')}</dt>
        <dd className="truncate text-fg-2">{where.repo}</dd>
        <dt className="text-muted">{t('orchestrator.whereWorkGoes.account')}</dt>
        <dd className="truncate text-st-wait">{t('orchestrator.whereWorkGoes.notConnected')}</dd>
      </>
    )
  return (
    <>
      <dt className="text-muted">{t('orchestrator.whereWorkGoes.repo')}</dt>
      <dd className="truncate">
        <button
          type="button"
          className="text-accent-ink hover:underline"
          onClick={() => run(window.moly.openExternal(`https://github.com/${where.repo}`))}
        >
          {where.repo}
        </button>
      </dd>
      <dt className="text-muted">{t('orchestrator.whereWorkGoes.account')}</dt>
      <dd className="truncate text-fg-2">{where.account}</dd>
    </>
  )
}

// A project that sets its own GitHub account is connected in its settings, not the space's.
function Connect({ project }: { project: Project }): React.JSX.Element {
  const ownAccount = project.overrides.githubAccountId !== undefined
  return (
    <div className="flex items-center gap-2 rounded-[7px] bg-bg-well px-2.5 py-2 text-xs text-fg-2">
      {t('orchestrator.whereWorkGoes.connectLine')}
      <button
        type="button"
        className="btn ml-auto"
        onClick={() =>
          ownAccount
            ? openSettings('general', null, project.id, null, 'push')
            : openSettings('general', project.spaceId, null, 'identity', 'push')
        }
      >
        {t('orchestrator.whereWorkGoes.connect')}
      </button>
    </div>
  )
}
