import { expect, it } from 'vitest'
import { installHint } from '../../src/main/storage/install-hint'
import { defaultState } from '../../src/main/store'
import { t } from '../../src/renderer/src/strings/t'
import type { AppState } from '../../src/shared/types'
import { sessionOf, taskOf } from '../fixtures/session'

function store(state: AppState): {
  get: () => AppState
  update: (fn: (d: AppState) => void) => AppState
} {
  return {
    get: () => state,
    update: (fn) => {
      fn(state)
      return state
    }
  }
}

it('asks the first turn after packages were freed to install them, once', () => {
  const state = defaultState()
  state.tasks = [taskOf('freed', { packagesFreed: true }), taskOf('other')]
  state.sessions = [sessionOf('a', { taskId: 'freed' }), sessionOf('b', { taskId: 'other' })]
  const s = store(state)
  expect(installHint(s, 'b')).toEqual([])
  expect(installHint(s, 'a')).toEqual([t('prompts.installPackages')])
  expect(state.tasks[0].packagesFreed).toBeUndefined()
  expect(installHint(s, 'a')).toEqual([])
})
