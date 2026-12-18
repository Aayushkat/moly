import { useState, type Dispatch, type SetStateAction } from 'react'
import type { ForeignSkill, SkillFileEdit, SkillsTarget } from '../../../../shared/types'
import { plural, t, type StringKey } from '../../strings/t'
import { useAction, type Action } from './hooks'

type ChangeOptions = { replace?: boolean; removeOnly?: boolean }

export type Decision = {
  removeOnly?: boolean
  files?: SkillFileEdit[]
  foreignKey?: string
  name: string
  target: SkillsTarget
  scope: string
  state: 'edited' | 'foreign'
}

export type Placement = Action & {
  adopt: (skill: ForeignSkill, target: SkillsTarget, scope: string) => Promise<void>
  save: () => Promise<void>
  replaceDecision: () => Promise<void>
  notice: string | null
  decision: Decision | null
  setDecision: Dispatch<SetStateAction<Decision | null>>
  // Resolves true when the change finished with no error and no decision opened.
  change: (
    name: string,
    target: SkillsTarget,
    scope: string,
    options?: ChangeOptions
  ) => Promise<boolean>
  toggle: (
    name: string,
    targets: SkillsTarget[],
    scope: string,
    removeOnly: boolean
  ) => Promise<void>
}

export function usePlacement(refresh: () => Promise<void>): Placement {
  const action = useAction()
  const { setError } = action
  const [notice, setNotice] = useState<string | null>(null)
  const [decision, setDecision] = useState<Decision | null>(null)
  function run<T>(
    work: () => Promise<T>,
    fallbackKey: StringKey,
    refreshAfter = true
  ): Promise<T | undefined> {
    setNotice(null)
    return action.run(async () => {
      const result = await work()
      if (refreshAfter) await refresh()
      return result
    }, fallbackKey)
  }
  async function decide(next: Decision): Promise<void> {
    if (next.state === 'edited' && !next.removeOnly) {
      const files = await run(
        async () => {
          const files = await window.moly.readSkillEdits(next.name, next.target.id)
          if (!files.length) await refresh()
          return files
        },
        'skills.diffFailed',
        false
      )
      if (!files) return
      setDecision(files.length ? { ...next, files } : null)
      return
    }
    setDecision(next)
  }
  const change = async (
    name: string,
    target: SkillsTarget,
    scope: string,
    { replace = false, removeOnly = false }: ChangeOptions = {}
  ): Promise<boolean> => {
    const state = target.states[name] ?? 'absent'
    if (removeOnly && state !== 'current' && state !== 'outdated' && state !== 'edited') {
      setError(t('skills.orphanChanged', { name, path: target.skillsDir }))
      return false
    }
    if ((state === 'edited' || state === 'foreign') && !replace && !target.links[name]) {
      setError(null)
      await decide({ name, target, scope, state, removeOnly })
      return false
    }
    const result = await run(
      () =>
        !removeOnly && (replace || state === 'absent')
          ? decision?.foreignKey && replace
            ? window.moly.replaceForeignSkill(target.id, decision.foreignKey)
            : window.moly.placeSkill(name, target.id, replace)
          : window.moly.removeSkill(name, target.id, removeOnly && replace),
      'skills.changeFailed'
    )
    if (!result) return false
    if (removeOnly && result.state !== 'absent' && result.state !== 'edited') {
      setError(t('skills.orphanChanged', { name, path: target.skillsDir }))
      return false
    }
    const resultState = result.state
    const decided = resultState === 'edited' || resultState === 'foreign'
    if (decided) {
      await decide({
        name,
        target,
        scope,
        state: resultState,
        removeOnly,
        foreignKey:
          decision?.name === name && decision.target.id === target.id
            ? decision.foreignKey
            : undefined
      })
    } else setDecision(null)
    if (result.skipped.length) setNotice(t('skills.skipped', { paths: result.skipped.join(', ') }))
    if (replace && state === 'edited' && result.state === 'current')
      setNotice(
        t('skills.replacedEdited') +
          (result.skipped.length
            ? ' ' + t('skills.skipped', { paths: result.skipped.join(', ') })
            : '')
      )
    return !decided
  }
  const toggle = async (
    name: string,
    targets: SkillsTarget[],
    scope: string,
    removeOnly: boolean
  ): Promise<void> => {
    for (const target of targets) {
      if (!(await change(name, target, scope, { removeOnly }))) return
    }
  }
  const replaceDecision = async (): Promise<void> => {
    if (!decision) return
    await change(decision.name, decision.target, decision.scope, {
      replace: true,
      removeOnly: decision.removeOnly
    })
  }
  const adopt = async (skill: ForeignSkill, target: SkillsTarget, scope: string): Promise<void> => {
    const key = skill.key
    if (!key) return
    const result = await run(() => window.moly.adoptSkill(target.id, key), 'skills.adoptFailed')
    if (!result) return
    if (result.kind === 'exists') {
      setDecision({
        name: result.name,
        target,
        scope,
        state: 'foreign',
        foreignKey: key
      })
      return
    }
    setNotice(
      [
        result.placements.length
          ? plural('skills.adopted', result.placements.length, { name: result.name })
          : t('skills.adopted.zero', { name: result.name }),
        result.different.length
          ? t('skills.adoptDifferent', { paths: result.different.join(', ') })
          : '',
        result.skipped.length ? t('skills.skipped', { paths: result.skipped.join(', ') }) : '',
        result.failed.length
          ? t('skills.adoptIssues', {
              paths: result.failed.map((item) => `${item.path}: ${item.message}`).join(', ')
            })
          : ''
      ]
        .filter(Boolean)
        .join('. ')
    )
  }
  const save = async (): Promise<void> => {
    if (!decision) return
    const result = await run(
      () => window.moly.saveSkillEdits(decision.name, decision.target.id),
      'skills.saveFailed'
    )
    if (!result) return
    setDecision(null)
    setNotice(
      [
        plural('skills.saveResult', result.updated, { name: decision.name }),
        result.edited.length ? plural('skills.saveEdited', result.edited.length) : '',
        result.failed.length
          ? t('skills.saveIssues', {
              paths: result.failed.map((item) => `${item.path}: ${item.message}`).join(', ')
            })
          : ''
      ]
        .filter(Boolean)
        .join('. ')
    )
  }
  return { ...action, adopt, save, replaceDecision, notice, decision, setDecision, change, toggle }
}
