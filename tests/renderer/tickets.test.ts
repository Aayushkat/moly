// @vitest-environment jsdom
import { act, createElement, type ReactElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { TicketPicker } from '../../src/renderer/src/components/TicketPicker'
import { t } from '../../src/renderer/src/strings/t'
import { render, flush, get, button, click, change, mockMoly } from '../fixtures/dom'
import type { Ticket, TicketList } from '../../src/shared/types'

const ticket: Ticket = {
  provider: 'github',
  id: '#123',
  title: 'Fix login bug',
  body: '',
  state: 'Open',
  url: 'https://github.com/example/repo/issues/123'
}
const lists: TicketList[] = [
  { provider: 'linear', tickets: [], error: 'Linear unavailable' },
  { provider: 'github', tickets: [ticket], error: null }
]
const listTickets = vi.fn(async (_projectId: string, scope: { githubOnly?: boolean }) =>
  scope.githubOnly ? lists.filter((list) => list.provider === 'github') : lists
)
const onSelect = vi.fn()
function picker(selected: Ticket | null = null, projectId = 'p'): ReactElement {
  return createElement(TicketPicker, { projectId, selected, onSelect, disabled: false })
}
beforeEach(() => {
  vi.clearAllMocks()
  mockMoly({ listTickets })
})
it('keeps provider errors alongside selectable tickets, filters rows and defaults to own issues', async () => {
  const view = render(picker())
  await flush()
  expect(listTickets).toHaveBeenCalledWith('p', { allGithub: false, githubOnly: false })
  expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
    'Linear unavailable'
  )
  await click(get(view.container, 'button[aria-pressed]'))
  expect(onSelect).toHaveBeenCalledWith(ticket)
  await change(get(view.container, 'input'), 'unmatched')
  expect(view.container.querySelector('[aria-pressed]')).toBeNull()
  expect(view.container.textContent).toContain(t('tickets.empty'))
  view.rerender(picker(ticket))
  expect(view.container.querySelector('[aria-pressed="true"]')).not.toBeNull()
  expect(listTickets).toHaveBeenCalledTimes(1)
  await click(button(view.container, t('tickets.all')))
  expect(listTickets).toHaveBeenLastCalledWith('p', { allGithub: true, githubOnly: true })
  expect(onSelect).toHaveBeenLastCalledWith(null)
  expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
    'Linear unavailable'
  )
})
it('ignores an obsolete request after the project changes', async () => {
  let finish: (value: TicketList[]) => void = () => {}
  listTickets.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  const view = render(picker())
  view.rerender(picker(null, 'next'))
  await flush()
  expect(listTickets).toHaveBeenLastCalledWith('next', { allGithub: false, githubOnly: false })
  await act(async () => finish([{ provider: 'github', tickets: [], error: 'Obsolete error' }]))
  expect(view.container.textContent).not.toContain('Obsolete error')
  expect(view.container.textContent).toContain(ticket.title)
})
it('keeps the Linear selection and list while changing only the GitHub scope', async () => {
  const linearTicket: Ticket = { ...ticket, provider: 'linear', id: 'ENG-12' }
  listTickets.mockResolvedValueOnce([
    { provider: 'linear', tickets: [linearTicket], error: null },
    { provider: 'github', tickets: [ticket], error: null }
  ])
  const view = render(picker(linearTicket))
  await flush()
  listTickets.mockResolvedValueOnce([{ provider: 'github', tickets: [], error: null }])
  await click(button(view.container, t('tickets.all')))
  expect(onSelect).not.toHaveBeenCalled()
  expect(listTickets).toHaveBeenLastCalledWith('p', { allGithub: true, githubOnly: true })
  expect(get(view.container, 'button[aria-pressed="true"]').textContent).toContain(linearTicket.id)
})

it('offers the space accounts action for the ticket project space', async () => {
  const { useMoly } = await import('../../src/renderer/src/store')
  const { defaultState } = await import('../../src/main/store')
  const state = defaultState()
  const spaceId = state.spaces[0].id
  state.projects = [
    { id: 'p', spaceId, name: 'p', slug: 'p', repoPath: '/p', secrets: [], overrides: {} }
  ]
  useMoly.setState({ state })
  listTickets.mockResolvedValueOnce([{ provider: 'linear', tickets: [], error: 'Expired' }])
  const view = render(picker())
  await flush()
  await click(button(view.container, 'Choose under Accounts in space settings'))
  expect(useMoly.getState()).toMatchObject({
    settingsView: 'general',
    settingsSpaceId: spaceId,
    settingsFocus: 'identity'
  })
})
