import { expect, it, vi } from 'vitest'
import { stateReconciler } from '../../src/main/state-reconciler'
import { defaultState } from '../../src/main/store'
import type { AppState } from '../../src/shared/types'

function setup(shuttingDown = false): {
  react: (state: AppState) => void
  start: ReturnType<typeof vi.fn>
  state: AppState
} {
  const state = defaultState()
  const start = vi.fn()
  const react = stateReconciler(structuredClone(state), {
    limits: { start },
    shuttingDown: () => shuttingDown
  })
  return { react, start, state }
}

function withAccount(state: AppState): AppState {
  const next = structuredClone(state)
  next.aiAccounts.push({
    id: 'a',
    vendor: 'claude',
    label: 'a',
    configDir: '/a',
    email: null,
    createdAt: ''
  })
  return next
}

it('a change that touches no limit target reconciles nothing', () => {
  const { react, start, state } = setup()
  const next = structuredClone(state)
  next.settings.sidebarCollapsed = !next.settings.sidebarCollapsed
  react(next)
  expect(start).not.toHaveBeenCalled()
})

it('a new account restarts limits once', () => {
  const { react, start, state } = setup()
  const accounted = withAccount(state)
  react(accounted)
  react(structuredClone(accounted))
  expect(start).toHaveBeenCalledOnce()
})

it('limits are not restarted while shutting down', () => {
  const { react, start, state } = setup(true)
  react(withAccount(state))
  expect(start).not.toHaveBeenCalled()
})

it('changing an account window switch reconciles the starter immediately', () => {
  const { react, start, state } = setup()
  const next = withAccount(state)
  react(next)
  start.mockClear()
  next.aiAccounts[0].startWindow = true
  react(next)
  react(structuredClone(next))
  expect(start).toHaveBeenCalledOnce()
})
