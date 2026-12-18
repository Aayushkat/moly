import { useState } from 'react'
import { ArrowDown, ArrowUp, Check, ListChecks, Lock, Plus, Trash, X } from 'lucide-react'
import type { SkillFlow, SkillsSnapshot } from '../../../../shared/types'
import { errorMessage } from '../../format'
import { useMoly } from '../../store'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { useAction } from './hooks'
import { SkillFlowEditor } from './SkillFlowEditor'
import { SkillFlowTotals } from './SkillFlowTotals'
import { presetResult, spaceTargetIds } from './view-model'

export function SkillFlowView({
  flow,
  data,
  refresh,
  deleted
}: {
  flow: SkillFlow
  data: SkillsSnapshot
  refresh: () => Promise<void>
  deleted: () => void
}): React.JSX.Element {
  const [editing, setEditing] = useState<'rename' | 'add' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  const used = useMoly((store) => store.state?.settings.newSessionSkillFlowId === flow.id)
  function toggleNewSessions(): Promise<void> {
    return run(async () => {
      setNotice(null)
      await window.moly.updateSettings({ newSessionSkillFlowId: used ? null : flow.id })
      if (used) return
      try {
        setNotice(presetResult(await window.moly.placeSkills(flow.skills, spaceTargetIds(data))))
      } catch (failure) {
        throw new Error(t('skillFlows.applyFailed', { detail: errorMessage(failure) }), {
          cause: failure
        })
      }
    }, 'skillFlows.changeFailed')
  }
  function change(action: () => Promise<void>): Promise<void> {
    return run(async () => {
      await action()
      await refresh()
    }, 'skillFlows.failed')
  }
  function saveSkills(skills: string[]): Promise<void> {
    return change(() => window.moly.saveSkillFlow({ ...flow, skills }))
  }
  function move(index: number, offset: number): Promise<void> {
    const skills = [...flow.skills]
    ;[skills[index], skills[index + offset]] = [skills[index + offset], skills[index]]
    return saveSkills(skills)
  }
  return (
    <>
      <header className="skills-head skills-library-head preset-head">
        <div>
          <h2>
            <ListChecks className="inline" />
            <span className="preset-name truncate" title={flow.name}>
              {flow.name}
            </span>
          </h2>
          <p>{t('skillFlows.intro')}</p>
        </div>
        <div className="preset-actions">
          <button
            type="button"
            className="btn btn-lg btn-ghost"
            aria-pressed={used}
            disabled={busy}
            onClick={() => void toggleNewSessions()}
          >
            {used && <Check />}
            {t('skillFlows.useForNewSessions')}
          </button>
          <button
            type="button"
            className="btn btn-lg btn-ghost"
            disabled={busy}
            onClick={() => setEditing('rename')}
          >
            {t('skillFlows.rename')}
          </button>
          <button
            type="button"
            className="btn btn-lg btn-ghost"
            disabled={busy}
            onClick={() =>
              void change(async () => {
                await window.moly.deleteSkillFlow(flow.id)
                deleted()
              })
            }
          >
            <Trash />
            {t('skillFlows.delete')}
          </button>
          <button
            type="button"
            className="btn btn-lg"
            disabled={busy}
            onClick={() => setEditing('add')}
          >
            <Plus />
            {t('skillFlows.add')}
          </button>
        </div>
      </header>
      {error && <ErrorBanner message={error} />}
      {notice && (
        <p role="status" className="text-xs whitespace-pre-line text-muted">
          {notice}
        </p>
      )}
      <h3 className="preset-section-title">{t('skillFlows.steps')}</h3>
      <div className="skills-table-scroll">
        <table className="skills-table flow-steps">
          <tbody>
            {flow.skills.map((name, index) => (
              <tr key={name}>
                <td className="num text-muted">{index + 1}</td>
                <td>
                  <b>{name}</b>
                  <p className="truncate">
                    {data.skills.find((skill) => skill.name === name)?.description ??
                      t('skillFlows.missingSkill')}
                  </p>
                </td>
                <td className="whitespace-nowrap">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`${t('skillFlows.moveUp')}: ${name}`}
                    disabled={busy || index === 0}
                    onClick={() => void move(index, -1)}
                  >
                    <ArrowUp />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`${t('skillFlows.moveDown')}: ${name}`}
                    disabled={busy || index === flow.skills.length - 1}
                    onClick={() => void move(index, 1)}
                  >
                    <ArrowDown />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`${t('skillFlows.remove')}: ${name}`}
                    disabled={busy}
                    onClick={() => void saveSkills(flow.skills.filter((skill) => skill !== name))}
                  >
                    <X />
                  </button>
                </td>
              </tr>
            ))}
            <tr className="flow-fixed">
              <td>
                <Lock aria-hidden="true" className="opacity-40" />
              </td>
              <td colSpan={2}>
                <b>{t('skillFlows.fixes')}</b>
                <p className="truncate">{t('skillFlows.fixesNote')}</p>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <SkillFlowTotals skills={flow.skills} />
      {editing && (
        <SkillFlowEditor
          mode={editing}
          flow={flow}
          skills={data.skills}
          close={() => setEditing(null)}
          saved={refresh}
        />
      )}
    </>
  )
}
