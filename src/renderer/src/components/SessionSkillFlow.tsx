import { ArrowDown, ArrowUp, Plus, Undo2, X } from 'lucide-react'
import { useState } from 'react'
import type { LibrarySkill, Session, SessionSkillFlow } from '../../../shared/types'
import {
  addRow,
  draftChanged,
  draftSkills,
  moveRow,
  startDraft,
  toggleRemoved,
  type DraftRow
} from '../skill-flow-draft'
import { t } from '../strings/t'
import { useAction } from './skills/hooks'
import { SkillPicker } from './skills/SkillPicker'
import { presetResult } from './skills/view-model'

function StepRow({
  index,
  muted,
  children
}: {
  index?: number
  muted?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <li
      className={`flex h-[30px] items-center gap-2 pr-2.5 pl-3.5 text-xs ${muted ? 'text-muted' : ''}`}
    >
      <span className="num w-3 text-right text-[11px] text-muted">{index}</span>
      {children}
    </li>
  )
}

function Tag({ children }: { children: string }): React.JSX.Element {
  return <span className="text-[10.5px] text-muted">{children}</span>
}

function IconButton({
  label,
  disabled,
  onClick,
  children
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

// The session's own copy of its skill flow: read it, change it on the go, save it, or turn it off.
export function SessionSkillFlow({
  session,
  flow
}: {
  session: Session
  flow: SessionSkillFlow
}): React.JSX.Element {
  const [rows, setRows] = useState<DraftRow[] | null>(null)
  const [library, setLibrary] = useState<LibrarySkill[] | null>(null)
  const [saveName, setSaveName] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  const fixes = t('work.panel.fixesStep')
  const kept = rows ? draftSkills(rows) : flow.skills
  const noneLeft = rows !== null && kept.length === 0

  const stopEditing = (): void => {
    setRows(null)
    setLibrary(null)
  }
  const apply = (draft: DraftRow[]): Promise<void> =>
    run(async () => {
      setNotice(null)
      const placed = await window.moly.editSkillFlow(session.id, draftSkills(draft))
      if (placed) setNotice(presetResult(placed))
      stopEditing()
    }, 'skillFlows.changeFailed')
  const turnOff = (): Promise<void> =>
    run(() => window.moly.turnOffSkillFlow(session.id), 'skillFlows.changeFailed')
  const openLibrary = (): Promise<void> =>
    run(async () => setLibrary((await window.moly.readSkills()).skills), 'skillFlows.changeFailed')
  const save = (name: string): Promise<void> =>
    run(async () => {
      const flows = (await window.moly.readSkills()).skillFlows
      const existing = flows.find(
        (entry) => entry.name.trim().toLowerCase() === name.trim().toLowerCase()
      )
      await window.moly.saveSkillFlow({
        id: existing?.id ?? crypto.randomUUID(),
        name: name.trim(),
        skills: flow.skills,
        kind: existing?.kind
      })
      setNotice(t('work.panel.saved', { name: name.trim() }))
      setSaveName(null)
    }, 'skillFlows.failed')

  return (
    <>
      <div className="flex min-h-6 items-center px-3.5 pt-3 pb-1">
        <h2 className="text-[11px] font-semibold text-muted">{t('work.panel.heading')}</h2>
        {!rows && (
          <button
            type="button"
            className="btn btn-ghost ml-auto"
            disabled={busy}
            onClick={() => {
              setNotice(null)
              setSaveName(null)
              setRows(startDraft(flow.skills))
            }}
          >
            {t('work.panel.edit')}
          </button>
        )}
      </div>
      <ol>
        {rows
          ? rows.map((row, index) => {
              const added = !flow.skills.includes(row.name)
              return (
                <StepRow
                  key={row.name}
                  index={
                    row.removed
                      ? undefined
                      : rows.slice(0, index).filter((r) => !r.removed).length + 1
                  }
                >
                  <span
                    className={`min-w-0 flex-1 truncate ${row.removed ? 'text-muted line-through' : ''}`}
                  >
                    {row.name}
                  </span>
                  {row.removed && <Tag>{t('work.panel.removed')}</Tag>}
                  {added && <Tag>{t('work.panel.added')}</Tag>}
                  {!row.removed && (
                    <>
                      <IconButton
                        label={t('skillFlows.moveUp')}
                        disabled={index === 0}
                        onClick={() => setRows(moveRow(rows, index, -1))}
                      >
                        <ArrowUp className="lucide size-3.5" />
                      </IconButton>
                      <IconButton
                        label={t('skillFlows.moveDown')}
                        disabled={index === rows.length - 1}
                        onClick={() => setRows(moveRow(rows, index, 1))}
                      >
                        <ArrowDown className="lucide size-3.5" />
                      </IconButton>
                    </>
                  )}
                  <IconButton
                    label={row.removed ? t('work.panel.undoRemove') : t('skillFlows.remove')}
                    onClick={() => setRows(toggleRemoved(rows, index))}
                  >
                    {row.removed ? (
                      <Undo2 className="lucide size-3.5" />
                    ) : (
                      <X className="lucide size-3.5" />
                    )}
                  </IconButton>
                </StepRow>
              )
            })
          : flow.skills.map((name, index) => (
              <StepRow key={name} index={index + 1}>
                {name}
              </StepRow>
            ))}
        {!noneLeft && (
          <StepRow index={kept.length + 1} muted>
            {fixes}
          </StepRow>
        )}
      </ol>
      {rows ? (
        <>
          {library && (
            <div className="mx-3 mt-1 rounded-md border border-line bg-bg p-1.5">
              <p className="px-1 pb-1 text-[11px] font-semibold text-muted">
                {t('work.panel.fromLibrary')}
              </p>
              <SkillPicker
                skills={library}
                taken={rows.map(({ name }) => name)}
                disabled={busy}
                pick={(name) => {
                  setRows(addRow(rows, name))
                  setLibrary(null)
                }}
              />
            </div>
          )}
          <div className="flex gap-1.5 px-3 pt-1.5">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void openLibrary()}
            >
              <Plus className="lucide size-3.5" />
              {t('skillFlows.add')}
            </button>
            <span className="flex-1" />
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={stopEditing}>
              {t('skillFlows.cancel')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || (!noneLeft && !draftChanged(rows, flow.skills))}
              onClick={() => void (noneLeft ? turnOff() : apply(rows))}
            >
              {noneLeft ? t('work.panel.turnOffChecks') : t('work.panel.apply')}
            </button>
          </div>
          <p className="px-3.5 pt-2 text-[11.5px] text-muted">
            {noneLeft ? t('work.panel.offHint') : t('work.panel.applyHint')}
          </p>
        </>
      ) : (
        <>
          <p className="px-3.5 pt-1.5 text-[11.5px] text-muted">
            {t('work.panel.source', { name: flow.name })}
          </p>
          {saveName === null ? (
            <div className="flex flex-wrap gap-1.5 px-3 pt-2">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => {
                  setNotice(null)
                  setSaveName('')
                }}
              >
                {t('work.panel.saveAs')}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => void turnOff()}
              >
                {t('work.panel.turnOff')}
              </button>
            </div>
          ) : (
            <form
              className="flex gap-1.5 px-3 pt-2"
              onSubmit={(event) => {
                event.preventDefault()
                void save(saveName)
              }}
            >
              <input
                autoFocus
                className="input min-w-0 flex-1"
                aria-label={t('work.panel.saveName')}
                maxLength={80}
                value={saveName}
                disabled={busy}
                onChange={(event) => setSaveName(event.target.value)}
              />
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => setSaveName(null)}
              >
                {t('skillFlows.cancel')}
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy || !saveName.trim()}>
                {t('work.panel.save')}
              </button>
            </form>
          )}
          {notice && (
            <p role="status" className="px-3.5 pt-1.5 text-[11.5px] text-muted">
              {notice}
            </p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="px-3.5 pt-1.5 text-xs whitespace-pre-line text-st-error">
          {error}
        </p>
      )}
    </>
  )
}
