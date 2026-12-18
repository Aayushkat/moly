// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it } from 'vitest'
import { AboutPage } from '../../src/renderer/src/components/settings/AboutPage'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { flush, mockMoly, render } from '../fixtures/dom'

beforeEach(() => useMoly.setState(useMoly.getInitialState(), true))

it('shows today’s command rows under diagnostics with session calls and outcomes', async () => {
  mockMoly({
    readCommandCounts: async () => [
      {
        command: 'overview',
        plain: 12,
        orchestrator: 3,
        planner: 2,
        checker: 1,
        errors: 4,
        refusals: 5,
        toolUnavailable: 6
      },
      {
        command: 'read_session',
        plain: 7,
        orchestrator: 0,
        planner: 0,
        checker: 0,
        errors: 0,
        refusals: 0,
        toolUnavailable: 0
      }
    ]
  })
  const { container } = render(createElement(AboutPage))
  await flush()
  const table = container.querySelector('table')
  expect([...(table?.querySelectorAll('thead th') ?? [])].map((cell) => cell.textContent)).toEqual(
    (
      [
        'command',
        'plain',
        'orchestrator',
        'planner',
        'checker',
        'errors',
        'refusals',
        'toolUnavailable'
      ] as const
    ).map((key) => t(`diagnostics.commands.${key}`))
  )
  expect(
    [...(table?.querySelectorAll('tbody tr') ?? [])].map((row) =>
      [...row.children].map((cell) => cell.textContent)
    )
  ).toEqual([
    ['overview', '12', '3', '2', '1', '4', '5', '6'],
    ['read_session', '7', '0', '0', '0', '0', '0', '0']
  ])
  expect(container.textContent?.indexOf(t('diagnostics.export'))).toBeLessThan(
    container.textContent?.indexOf(t('diagnostics.commands.title')) ?? 0
  )
  expect(container.textContent).not.toContain(t('diagnostics.commands.none'))
})

it('shows a plain empty line when no commands were called today', async () => {
  mockMoly({})
  const { container } = render(createElement(AboutPage))
  await flush()
  expect(container.textContent).toContain(t('diagnostics.commands.none'))
  expect(container.querySelector('table')).toBeNull()
})

it('shows a read failure in an error banner without an empty line', async () => {
  mockMoly({
    readCommandCounts: async () => {
      throw new Error('Counts cannot be read')
    }
  })
  const { container } = render(createElement(AboutPage))
  await flush()
  expect(container.querySelector('[role=alert]')?.textContent).toBe('Counts cannot be read')
  expect(container.textContent).not.toContain(t('diagnostics.commands.none'))
  expect(container.querySelector('table')).toBeNull()
})

it('shows loading while the read is pending', () => {
  mockMoly({ readCommandCounts: () => new Promise(() => {}) })
  const { container } = render(createElement(AboutPage))
  expect(container.querySelector('[role=status]')?.textContent).toBe(
    t('diagnostics.commands.loading')
  )
  expect(container.textContent).not.toContain(t('diagnostics.commands.none'))
})
