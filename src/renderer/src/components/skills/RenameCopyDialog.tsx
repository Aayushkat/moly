import { useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { canRenamePack, type SkillCopyName } from '../../../../shared/types'
import { t, type StringKey } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { useAction, useModal } from './hooks'
import type { SameName, SameNameCopy } from './tidy'

const KEEPS_NAME: Partial<Record<SameNameCopy['pack']['kind'], StringKey>> = {
  plugin: 'skills.renameWhy.plugin',
  synced: 'skills.renameWhy.synced',
  suite: 'skills.renameWhy.suite'
}

const renamable = (copy: SameNameCopy): boolean =>
  canRenamePack(copy.pack.kind) && !copy.skill.fromLibrary

const keepsName = (copy: SameNameCopy): StringKey =>
  copy.skill.fromLibrary
    ? 'skills.renameWhy.library'
    : (KEEPS_NAME[copy.pack.kind] ?? 'skills.renameNotAllowed')

const suggestedName = (name: string, copy: SameNameCopy): string =>
  `${name}-${copy.pack.name.split(/[/ @]/)[0].toLowerCase()}`

export function RenameCopyDialog({
  same,
  close,
  renamed
}: {
  same: SameName
  close: () => void
  renamed: (copy: SameNameCopy, to: string, previous: SkillCopyName) => Promise<void>
}): React.JSX.Element {
  const { busy, error, run } = useAction()
  const modal = useModal(close, busy)
  const [chosen, setChosen] = useState<SameNameCopy | undefined>(same.copies.find(renamable))
  const [name, setName] = useState(chosen ? suggestedName(same.name, chosen) : '')
  return (
    <dialog {...modal} className="skills-decision skills-add" aria-labelledby="rename-copy-title">
      <h2 id="rename-copy-title">
        {t('skills.renameTitle')} <span className="mono">{same.name}</span>
      </h2>
      <div className="skills-add-body">
        <p>{t('skills.renameBody')}</p>
        <div className="skills-rename-copies" role="radiogroup">
          {same.copies.map((copy) => {
            const fixed = !renamable(copy)
            return (
              <label key={copy.pack.id} className={fixed ? 'is-fixed' : ''}>
                <input
                  type="radio"
                  name="rename-copy"
                  checked={chosen === copy}
                  disabled={busy || fixed}
                  onChange={() => {
                    setChosen(copy)
                    setName(suggestedName(same.name, copy))
                  }}
                />
                <span className="min-w-0">
                  <b>{copy.pack.name}</b>
                  <span className="skills-muted">
                    {t(fixed ? keepsName(copy) : 'skills.renameCan')}
                  </span>
                </span>
              </label>
            )
          })}
        </div>
        <label className="field">
          {t('skills.renameNew')}
          <input
            className="input mono"
            value={name}
            disabled={busy || !chosen}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {chosen?.pack.kind === 'skillssh' && (
          <p className="skills-note">
            <TriangleAlert aria-hidden="true" />
            {t('skills.renameSkillsSh')}
          </p>
        )}
        {error && <ErrorBanner message={error} />}
      </div>
      <footer>
        <button type="button" className="btn btn-lg" disabled={busy} onClick={close}>
          {t('skills.cancel')}
        </button>
        <button
          type="button"
          className="btn btn-lg btn-primary"
          disabled={busy || !chosen || !name.trim()}
          onClick={() =>
            chosen &&
            void run(async () => {
              const to = name.trim()
              const previous = await window.moly.renameSkillCopy(chosen.skill.path, to)
              await renamed(chosen, to, previous)
            }, 'skills.renameFailed')
          }
        >
          {t('skills.renameDo')}
        </button>
      </footer>
    </dialog>
  )
}
