// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { JiraPage } from '../../src/renderer/src/components/JiraPage'
import { t } from '../../src/renderer/src/strings/t'
import type { TicketSourceSetup } from '../../src/shared/types'
import { button, change, click, flush, get, mockMoly, render } from '../fixtures/dom'

const setup: TicketSourceSetup = {
  account: 'team.atlassian.net',
  key: { status: 'passed', message: 'Token accepted' },
  tickets: { status: 'failed', message: 'Jira did not accept the filter: bad JQL', count: null },
  ready: false
}

it("shows what the space's filter finds and saves a new filter", async () => {
  const state = defaultState()
  const space = { ...state.spaces[0], jiraFilter: 'project = OPS' }
  const setJiraFilter = vi.fn().mockResolvedValue(state)
  const jiraSetup = vi.fn().mockResolvedValue(setup)
  mockMoly({ jiraSetup, setJiraFilter })
  const view = render(createElement(JiraPage, { state, space }))
  await flush()
  expect(jiraSetup).toHaveBeenCalledWith(space.id)
  expect(get(view.container, 'p[role="alert"]').textContent).toBe(setup.tickets.message)
  const input = get(view.container, `input[aria-label="${t('jira.filter.label')}"]`)
  expect(input.value).toBe('project = OPS')
  const save = button(view.container, t('jira.filter.save'))
  expect(save.disabled).toBe(true)
  await change(input, 'project = WEB')
  await click(save)
  expect(setJiraFilter).toHaveBeenCalledWith(space.id, 'project = WEB')
})
