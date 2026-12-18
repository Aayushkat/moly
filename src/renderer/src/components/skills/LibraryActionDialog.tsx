import { useState } from 'react'
import { TriangleAlert, Trash2 } from 'lucide-react'
import type { SkillsSnapshot } from '../../../../shared/types'
import type { StringKey } from '../../strings/t'
import { plural, t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { ScopePicker } from './ScopePicker'
import { useAction, useModal } from './hooks'
import { placeable, managed, scopeKey, switchTargets } from './view-model'

export type LibraryAction = 'manage' | 'tag' | 'preset' | 'place' | 'remove'
export function LibraryActionDialog({
  action,
  data,
  names,
  close,
  refresh,
  completed,
  openPreset
}: {
  action: LibraryAction
  data: SkillsSnapshot
  names: string[]
  close: () => void
  refresh: () => Promise<void>
  completed: (notice?: string, removed?: boolean) => void
  openPreset?: (id: string) => void
}): React.JSX.Element {
  const { busy, error, run } = useAction()
  const modal = useModal(close, busy)
  const [name, setName] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const scopes = data.scopes.filter(placeable)
  const [key, setKey] = useState(scopes[0] ? scopeKey(scopes[0].scope) : '')
  const scope = scopes.find((scope) => scopeKey(scope.scope) === key)
  const targets = scope ? switchTargets(scope) : []
  const tags = [...new Set(data.skills.flatMap((skill) => skill.tags))].sort()
  const count = data.scopes.reduce(
    (total, scope) =>
      total +
      scope.targets.reduce(
        (n, target) => n + names.filter((name) => managed(target.states[name])).length,
        0
      ),
    0
  )
  async function act(work: () => Promise<void | string>, keepOpen = false): Promise<void> {
    const done = await run(async () => {
      try {
        return { presetId: await work() }
      } finally {
        await refresh()
      }
    }, 'skillBatch.failed')
    if (!done) return
    if (done.presetId) openPreset?.(done.presetId)
    if (!keepOpen) close()
  }
  async function place(): Promise<void> {
    const result = await window.moly.placeSkills(
      names,
      targets.map((target) => target.id)
    )
    if (result.failed.length)
      throw new Error(result.failed.map((item) => `${item.path}: ${item.message}`).join('\n'))
    completed(
      plural('skillBatch.placed', result.changed) +
        (result.skipped ? t('skillBatch.skipped', { count: result.skipped }) : '')
    )
  }
  const mode = renaming !== null ? 'rename' : creating ? 'create' : action
  const copy: Record<typeof mode, { title: string; label: StringKey }> = {
    rename: { title: t('skillBatch.rename'), label: 'skillBatch.rename' },
    create: { title: t('skillBatch.newPreset'), label: 'skillBatch.create' },
    manage: { title: t('skillBatch.tags'), label: 'skillBatch.done' },
    tag: { title: t('skillBatch.addTag'), label: 'skillBatch.add' },
    preset: { title: t('skillBatch.preset'), label: 'skillBatch.add' },
    place: {
      title: plural('skillBatch.turnOnTitle', names.length),
      label: 'skillBatch.on'
    },
    remove: {
      title: plural('skillBatch.removeTitle', names.length, { name: names[0] }),
      label: 'skillBatch.remove'
    }
  }
  const { title, label } = copy[mode]
  const textField = mode === 'tag' || mode === 'rename' || mode === 'create'
  const trash = t('skillBatch.trash')
  const removeBody = count
    ? plural('skillBatch.removeBody', count, { trash })
    : t('skillBatch.removeBody.zero', { trash })
  const [beforeTrash, afterTrash] = removeBody.split(trash)
  return (
    <dialog
      {...modal}
      className="skills-decision skills-add"
      aria-labelledby="library-action-title"
    >
      <h2 id="library-action-title">
        {mode === 'remove' && <TriangleAlert aria-hidden="true" />}
        {title}
      </h2>
      <div className="skills-add-body">
        {textField && (
          <label className="field">
            {t(action === 'tag' ? 'skillBatch.tag' : 'skillBatch.name')}
            <input
              className="input"
              autoFocus
              maxLength={80}
              placeholder={mode === 'tag' ? t('skillBatch.tagPlaceholder') : undefined}
              value={name}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        )}
        {mode === 'create' && (
          <p className="text-muted">{plural('skillBatch.presetSelection', names.length)}</p>
        )}
        {action === 'manage' && renaming === null && (
          <div className="skill-tag-manager">
            {tags.map((tag) => (
              <div className="skill-tag-row" key={tag}>
                <span className="skill-tags">
                  <span className="truncate" title={tag}>
                    {tag}
                  </span>
                </span>
                <span className="num text-muted">
                  {data.skills.filter((skill) => skill.tags.includes(tag)).length}
                </span>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    setRenaming(tag)
                    setName(tag)
                  }}
                >
                  {t('skillBatch.rename')}
                </button>
                <button
                  className="icon-btn sm"
                  aria-label={t('skillBatch.delete')}
                  title={t('skillBatch.delete')}
                  disabled={busy}
                  onClick={() => void act(() => window.moly.renameSkillTag(tag, null), true)}
                >
                  <Trash2 aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
        {action === 'preset' && !creating && (
          <div className="preset-selection">
            {data.presets.map((preset) => (
              <button
                className="preset-choice"
                key={preset.id}
                disabled={busy}
                onClick={() =>
                  void act(() =>
                    window.moly.saveSkillPreset({
                      ...preset,
                      skills: [...new Set([...preset.skills, ...names])]
                    })
                  )
                }
              >
                {preset.name}
              </button>
            ))}
            <button
              type="button"
              className="preset-choice"
              disabled={busy}
              onClick={() => setCreating(true)}
            >
              {t('skillBatch.newPresetRow')}
            </button>
          </div>
        )}
        {action === 'place' && (
          <ScopePicker
            label={t('skillBatch.in')}
            scopes={scopes}
            scope={key}
            onScope={setKey}
            disabled={busy}
          />
        )}
        {action === 'place' && <p className="skills-add-hint">{t('skills.turnOnNote')}</p>}
        {action === 'remove' && (
          <>
            <ul className="skill-remove-names">
              {names.slice(0, 5).map((name) => (
                <li key={name}>{name}</li>
              ))}
              {names.length > 5 && (
                <li>{t('skillBatch.removeMore', { count: names.length - 5 })}</li>
              )}
            </ul>
            <p>
              {beforeTrash}
              {afterTrash !== undefined && (
                <>
                  <span className="mono">{trash}</span>
                  {afterTrash}
                </>
              )}
            </p>
          </>
        )}
        {error && <ErrorBanner message={error} />}
      </div>
      <footer>
        <button type="button" className="btn btn-lg" disabled={busy} onClick={close}>
          {t(action === 'manage' && renaming === null ? 'skillBatch.done' : 'skillBatch.cancel')}
        </button>
        {(textField || action === 'place' || action === 'remove') && (
          <button
            type="button"
            className={`btn btn-lg btn-primary ${action === 'remove' ? 'skill-remove-confirm' : ''}`}
            disabled={
              busy || (textField && !name.trim()) || (action === 'place' && !targets.length)
            }
            onClick={() =>
              void act(async () => {
                if (renaming !== null) {
                  await window.moly.renameSkillTag(renaming, name)
                  setRenaming(null)
                } else if (action === 'tag') {
                  await window.moly.tagSkills(names, name)
                  completed(plural('skillBatch.tagged', names.length))
                } else if (creating) {
                  const id = crypto.randomUUID()
                  await window.moly.saveSkillPreset({ id, name, skills: names })
                  return id
                } else if (action === 'place') await place()
                else {
                  await window.moly.removeLibrarySkills(names)
                  completed(undefined, true)
                }
                return undefined
              }, action === 'manage')
            }
          >
            {t(label)}
          </button>
        )}
      </footer>
    </dialog>
  )
}
