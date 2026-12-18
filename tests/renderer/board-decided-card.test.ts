// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import type { LedNeed } from '../../src/renderer/src/board-orchestrators'
import { LedNeedCard } from '../../src/renderer/src/components/BoardOrchestrators'
import { openOrchestratorTask } from '../../src/renderer/src/store'
import { button, click, flush, mockMoly, render } from '../fixtures/dom'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { t } from '../../src/renderer/src/strings/t'

vi.mock('../../src/renderer/src/store', () => ({
  useMoly: () => undefined,
  openOrchestratorTask: vi.fn(async () => {}),
  run: vi.fn(),
  select: vi.fn()
}))

const need: Extract<LedNeed, { kind: 'decided' }> = {
  kind: 'decided',
  key: 'decided/t',
  since: '2026-11-19T10:00:00Z',
  projectId: 'p',
  project: 'Project',
  space: { id: 's', name: 'Space', color: 210, icon: 'flask' },
  task: {
    id: 't',
    goalId: 'g',
    title: 'Export sessions',
    dependsOn: [],
    molyTaskId: 'm',
    step: 'ready',
    status: 'idle',
    waitsUntil: null,
    ...TASK_PLAN
  }
}

it('explains the timer choice and lets the author open or accept the task', async () => {
  let finish: (() => void) | undefined
  const accept = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  mockMoly({ acceptOrchestratorTask: accept })
  const { container } = render(
    createElement(LedNeedCard, {
      need,
      state: defaultState(),
      filtered: true,
      now: new Date('2026-11-19T11:00:00Z')
    })
  )
  expect(container.textContent).toContain(
    'Moly chose for you on a question you did not answer. Check it, then Accept.'
  )
  await click(button(container, 'Orchestrator'))
  expect(openOrchestratorTask).toHaveBeenCalledWith('p', 't')
  await click(button(container, 'Accept'))
  expect(accept).toHaveBeenCalledExactlyOnceWith('p', 't', undefined)
  expect(button(container, 'Accepting…').disabled).toBe(true)
  finish?.()
  await flush()
})

it('shows an Accept failure and allows a retry', async () => {
  const accept = vi
    .fn()
    .mockRejectedValueOnce(new Error('The project folder has uncommitted changes.'))
    .mockResolvedValueOnce(undefined)
  mockMoly({ acceptOrchestratorTask: accept })
  const { container } = render(
    createElement(LedNeedCard, {
      need,
      state: defaultState(),
      filtered: true,
      now: new Date('2026-11-19T11:00:00Z')
    })
  )
  await click(button(container, 'Accept'))
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'The project folder has uncommitted changes.'
  )
  await click(button(container, 'Accept'))
  expect(accept).toHaveBeenCalledTimes(2)
  expect(container.querySelector('[role="alert"]')).toBeNull()
})

it('shows the files in the way of the task it names, sets them aside for that task, or cancels', async () => {
  const inTheWay = { taskId: 'dep', title: 'Add site', files: ['site/a.html', '.gitignore'] }
  const accept = vi
    .fn()
    .mockResolvedValueOnce(inTheWay)
    .mockResolvedValueOnce(inTheWay)
    .mockResolvedValueOnce(null)
  mockMoly({ acceptOrchestratorTask: accept })
  const { container } = render(
    createElement(LedNeedCard, {
      need,
      state: defaultState(),
      filtered: true,
      now: new Date('2026-11-19T11:00:00Z')
    })
  )
  await click(button(container, 'Accept'))
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    t('orchestrator.inTheWay.line', { title: 'Add site' })
  )
  expect(container.querySelector('[role="alert"] svg')).not.toBeNull()
  const files = container.querySelector(`[aria-label="${t('orchestrator.inTheWay.files')}"]`)
  expect([...(files?.querySelectorAll('li') ?? [])].map((li) => li.textContent)).toEqual([
    'site/a.html',
    '.gitignore'
  ])
  await click(button(container, 'Cancel'))
  expect(container.querySelector('[role="alert"]')).toBeNull()
  expect(accept).toHaveBeenCalledTimes(1)

  await click(button(container, 'Accept'))
  await click(button(container, 'Set copies aside and merge'))
  expect(accept).toHaveBeenLastCalledWith('p', 't', 'dep')
  await flush()
  expect(container.querySelector('[role="alert"]')).toBeNull()
})
