import { useState } from 'react'
import { ChevronRight, FileText, Info, Plus, Sparkles } from 'lucide-react'
import { PROJECT_SKILL_FOLDERS, SKILL_FILE } from '../../../../shared/project-skills'
import type { ProjectSkill, SkillUsage } from '../../../../shared/types'
import { ageLabel, agentName } from '../../format'
import { t, tAround } from '../../strings/t'
import { AgentLogo } from '../AgentLogo'
import { ErrorBanner } from '../ErrorBanner'
import { useAction, useLoaded, useModal } from './hooks'

const [CLAUDE_FOLDER, CODEX_FOLDER] = PROJECT_SKILL_FOLDERS.map(({ dir }) => dir)

function author(skill: ProjectSkill): string {
  if (skill.by.kind === 'you') return t('skills.byYou')
  return t('skills.byTask', {
    agent: skill.by.agent ? agentName(skill.by.agent) : t('skills.byAgent'),
    task: skill.by.task
  })
}

const byLine = (skill: ProjectSkill, now: Date): string =>
  `${author(skill)} · ${ageLabel(skill.at, now)}`

const callsOf = (name: string, usage: SkillUsage | null): number =>
  (usage?.skills ?? [])
    .filter((use) => use.name === name && use.pack === undefined)
    .reduce((sum, use) => sum + use.calls, 0)

// Skills in the repository's own folders that Moly did not place; they go to git with the code.
export function ProjectSkills({
  projectId,
  project,
  usage,
  created
}: {
  projectId: string
  project: string
  usage: SkillUsage | null
  created: () => void
}): React.JSX.Element {
  const [creating, setCreating] = useState(false)
  const opening = useAction()
  const skills = useLoaded(
    () => window.moly.readProjectSkills(projectId),
    [projectId],
    'skills.writtenFailed'
  )
  const [before, between, after] = tAround('skills.writtenWhere', ['claude', 'codex'])
  const now = new Date()
  return (
    <section className="skills-own" aria-label={t('skills.writtenTitle')}>
      <div className="skills-own-head">
        <h3>{t('skills.writtenTitle')}</h3>
        <span className="text-muted">
          {before}
          <span className="mono">{CLAUDE_FOLDER}</span>
          {between}
          <span className="mono">{CODEX_FOLDER}</span>
          {after}
        </span>
        <button type="button" className="btn ml-auto" onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" />
          {t('skills.newProjectSkill')}
        </button>
      </div>
      {skills.error && <ErrorBanner message={skills.error} onRetry={skills.reload} />}
      {opening.error && <ErrorBanner message={opening.error} />}
      {skills.value?.length === 0 && <p className="text-muted">{t('skills.writtenNone')}</p>}
      {skills.value && skills.value.length > 0 && (
        <ul>
          {skills.value.map((skill) => (
            <li key={`${skill.taskId ?? ''}:${skill.name}`}>
              <span className="skills-own-icon">
                <FileText aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <b>{skill.name}</b>
                {skill.branch && (
                  <>
                    {' '}
                    <span className="skill-state edited" title={t('skills.onBranchTitle')}>
                      {t('skills.onBranch', { branch: skill.branch })}
                    </span>
                  </>
                )}
                <p className="truncate">{skill.description}</p>
              </div>
              <span className="skills-own-by text-muted">
                {skill.by.kind === 'task' && skill.by.agent ? (
                  <AgentLogo agent={skill.by.agent} />
                ) : (
                  <Sparkles aria-hidden="true" />
                )}
                {byLine(skill, now)}
              </span>
              <span className="num text-muted">
                {t('skills.calls', { count: callsOf(skill.name, usage) })}
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('skills.openSkillFile', { name: skill.name })}
                title={t('skills.openSkillFile', { name: skill.name })}
                disabled={opening.busy}
                onClick={() =>
                  void opening.run(
                    () => window.moly.openProjectSkill(projectId, skill.name, skill.taskId),
                    'skills.editorFailed'
                  )
                }
              >
                <ChevronRight />
              </button>
            </li>
          ))}
        </ul>
      )}
      {creating && (
        <NewProjectSkillDialog
          projectId={projectId}
          project={project}
          close={() => setCreating(false)}
          created={(name) => {
            setCreating(false)
            skills.reload()
            created()
            void opening.run(
              () => window.moly.openProjectSkill(projectId, name, null),
              'skills.editorFailed'
            )
          }}
        />
      )}
    </section>
  )
}

function NewProjectSkillDialog({
  projectId,
  project,
  close,
  created
}: {
  projectId: string
  project: string
  close: () => void
  created: (name: string) => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [when, setWhen] = useState('')
  const { busy, error, run } = useAction()
  const modal = useModal(close, busy)
  const path = `${CLAUDE_FOLDER}/${name.trim() || '…'}/${SKILL_FILE}`
  const [beforePath, afterPath] = tAround('skills.newSkillCreates', ['path'])
  async function create(): Promise<void> {
    const done = await run(async () => {
      await window.moly.createProjectSkill(projectId, name, when)
      return true
    }, 'skills.createSkillFailed')
    if (done) created(name.trim())
  }
  return (
    <dialog {...modal} className="skills-decision" aria-labelledby="new-project-skill-title">
      <h2 id="new-project-skill-title">{t('skills.newSkillTitle', { project })}</h2>
      <label className="field mt-3">
        {t('skills.newSkillName')}
        <input
          className="input mono text-xs"
          autoFocus
          aria-label={t('skills.newSkillName')}
          value={name}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="field mt-3">
        {t('skills.newSkillWhen')}
        <textarea
          className="input skills-own-when"
          aria-label={t('skills.newSkillWhen')}
          value={when}
          disabled={busy}
          onChange={(event) => setWhen(event.target.value)}
        />
      </label>
      <p className="skills-note mt-3">
        <Info aria-hidden="true" />
        <span>
          {beforePath}
          <span className="mono">{path}</span>
          {afterPath} {t('skills.newSkillCommitted')}
        </span>
      </p>
      {error && <ErrorBanner message={error} />}
      <footer>
        <button type="button" className="btn btn-lg" disabled={busy} onClick={close}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="btn btn-lg btn-primary"
          disabled={busy}
          onClick={() => void create()}
        >
          {t('skills.createAndOpen')}
        </button>
      </footer>
    </dialog>
  )
}
