// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Vendor } from '../../src/shared/types'
import { defaultState } from '../../src/main/store'
import { HandoffControl } from '../../src/renderer/src/components/HandoffControl'
import { useMoly } from '../../src/renderer/src/store'
import { sessionOf, taskOf } from '../fixtures/session'
import { button, click, render } from '../fixtures/dom'

const initial = useMoly.getState()
beforeEach(() => {
  useMoly.setState(initial, true)
})

it('a menu left open when the control turns disabled offers nothing to pick', async () => {
  const state = defaultState()
  const space = state.spaces[0]
  space.identity.grokAccountId = 'g'
  state.projects.push({
    id: 'project',
    spaceId: space.id,
    name: 'Repo',
    slug: 'repo',
    repoPath: '/repo',
    secrets: [],
    overrides: {}
  })
  state.tasks.push(taskOf('t'))
  const session = sessionOf('s', { taskId: 't' })
  useMoly.setState({ state })
  const onPick = vi.fn<(vendor: Vendor) => void>()
  const control = (disabled: boolean): ReturnType<typeof createElement> =>
    createElement(HandoffControl, { session, className: 'btn', disabled, onPick })

  const view = render(control(false))
  const trigger = (): HTMLButtonElement => button(view.container, 'Hand off to another agent')
  await click(trigger())
  const items = [...view.container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
  expect(items.map((item) => item.textContent)).toEqual(
    ['Codex', 'Grok'].map((name) => expect.stringContaining(name))
  )
  view.rerender(control(true))
  for (const item of items) await click(item)

  expect(onPick).not.toHaveBeenCalled()
  expect(view.container.querySelector('[role="menuitem"]')).toBeNull()
  expect(trigger().getAttribute('aria-expanded')).toBe('false')
  view.rerender(control(false))
  expect(view.container.querySelector('[role="menuitem"]')).toBeNull()
})
