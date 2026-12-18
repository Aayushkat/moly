// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WhereWorkGoes } from '../../src/renderer/src/components/WhereWorkGoes'
import { useMoly } from '../../src/renderer/src/store'
import type { WorkDestination } from '../../src/shared/orchestrator/destination'
import { IDENTITY } from '../fixtures/identity'
import { button, click, flush, mockMoly, render } from '../fixtures/dom'
import { startState } from '../fixtures/start-accounts'

const state = startState()

const onSendEachTask = vi.fn()

beforeEach(() => useMoly.setState({ ...useMoly.getInitialState(), state }, true))
afterEach(() => act(() => useMoly.setState(useMoly.getInitialState(), true)))

const REPO = `${IDENTITY.github.owner}/${IDENTITY.github.repo}`

const github: WorkDestination = {
  kind: 'github',
  folder: '~/projects/molylab',
  repo: REPO,
  account: 'octo'
}

async function shown(where: WorkDestination, sendEachTask = false): Promise<HTMLElement> {
  mockMoly({ readWorkDestination: async () => where })
  const { container } = render(
    createElement(WhereWorkGoes, { projectId: 'p', sendEachTask, onSendEachTask })
  )
  await flush()
  return container
}

it('says work stays on this Mac without GitHub', async () => {
  const block = await shown({ kind: 'this-mac', folder: '~/projects/molylab' })
  expect(block.textContent).toContain('Finished work is saved to your project on this Mac.')
  expect(block.textContent).toContain('~/projects/molylab')
  expect(block.textContent).not.toContain('GitHub project')
  expect(block.querySelector('[role="switch"]')).toBeNull()
})

it('says work waits for GitHub, names the project and account, and how to send it', async () => {
  const block = await shown(github)
  expect(block.textContent).toContain(
    'Finished work waits on this Mac until you send it to GitHub.'
  )
  expect(block.textContent).toContain('ask in the chat:')
  expect(block.querySelector('q')?.textContent).toBe('open a pull request on GitHub')
  expect(block.textContent).toContain('Off: you decide in the chat when work goes to GitHub.')
  expect(button(block, REPO)).toBeDefined()
  expect(block.textContent).toContain('octo')
  const each = button(block, 'Send each task to GitHub for review first')
  expect(each.getAttribute('aria-checked')).toBe('false')
  await click(each)
  expect(onSendEachTask).toHaveBeenCalledWith(true)
})

it('says each task goes to GitHub first while the per-task switch is on', async () => {
  const block = await shown(github, true)
  expect(block.textContent).toContain(
    'Each finished task goes to GitHub for review first, then joins your project.'
  )
  expect(block.textContent).not.toContain('ask in the chat')
  expect(block.textContent).toContain('On: one review on GitHub per task.')
  expect(
    button(block, 'Send each task to GitHub for review first').getAttribute('aria-checked')
  ).toBe('true')
})

it("opens the space's settings from Connect when the space has no GitHub account", async () => {
  const block = await shown({
    kind: 'github-not-connected',
    folder: '~/projects/molylab',
    repo: REPO
  })
  expect(block.textContent).toContain('Finished work is saved to your project on this Mac.')
  expect(block.textContent).toContain('Not connected in this space')
  expect(block.querySelector('[role="switch"]')).toBeNull()
  await click(button(block, 'Connect'))
  expect(useMoly.getState()).toMatchObject({
    settingsView: 'general',
    settingsSpaceId: state.spaces[0].id,
    settingsFocus: 'identity'
  })
})

it("opens the project's settings from Connect when the project sets its own GitHub account", async () => {
  useMoly.setState({
    state: {
      ...state,
      projects: [{ ...state.projects[0], overrides: { githubAccountId: null } }]
    }
  })
  const block = await shown({
    kind: 'github-not-connected',
    folder: '~/projects/molylab',
    repo: REPO
  })
  await click(button(block, 'Connect'))
  expect(useMoly.getState()).toMatchObject({ settingsSpaceId: null, settingsProjectId: 'p' })
})
