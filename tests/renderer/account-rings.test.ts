// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { beforeEach, expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { AccountsPanel } from '../../src/renderer/src/components/AccountsPanel'
import { useMoly } from '../../src/renderer/src/store'
import { get, mockMoly, render } from '../fixtures/dom'

const initial = useMoly.getState()
beforeEach(() => useMoly.setState(initial, true))

it('styles the usage ring and its tones', () => {
  const css = readFileSync('src/renderer/src/main.css', 'utf8')
  expect(css.match(/\.usage-ring > svg:not\(\.usage-flake\)\s*{([^}]+)}/)?.[1]).toContain(
    'stroke-width: 3'
  )
  expect(css.match(/\.usage-value\.warn\s*{([^}]+)}/)?.[1]).toContain('stroke: var(--st-paused)')
  expect(css.match(/\.usage-value\.full\s*{([^}]+)}/)?.[1]).toContain('stroke: var(--st-error)')
  expect(css.match(/\.usage-inner\s*{([^}]+)}/)?.[1]).toContain('stroke-width: 1.5')
  const compact = css.match(/\.usage-ring\.compact\s*{([^}]+)}/)?.[1]
  expect(compact).toContain('width: 16px')
  expect(compact).toContain('height: 16px')
  expect(css.match(/\.usage-ring\.compact > svg:not\(\.usage-flake\)\s*{([^}]+)}/)?.[1]).toContain(
    'stroke-width: 4'
  )
  const innerCompact = css.match(/\.usage-ring\.compact \.usage-inner\s*{([^}]+)}/)?.[1]
  expect(innerCompact).toContain('r: 8px')
  expect(innerCompact).toContain('stroke-width: 2.5')
  const logo = css.match(/\.usage-ring \.agent-logo\s*{([^}]+)}/)?.[1]
  expect(logo).toContain('width: 12px')
  expect(logo).toContain('height: 12px')
})

it('uses the same two rings in Settings Accounts', () => {
  mockMoly({})
  const state = defaultState()
  state.aiAccounts = [
    { id: 'a', vendor: 'claude', label: 'Work', email: null, configDir: '/fake', createdAt: '' }
  ]
  useMoly.setState({
    limits: [
      {
        accountId: 'a',
        fiveHour: { usedPct: 0, resetsAt: null },
        weekly: { usedPct: 77, resetsAt: null },
        fetchedAt: '',
        source: 'live-event',
        stale: false
      }
    ]
  })
  const { container } = render(createElement(AccountsPanel, { state }))
  const row = get(container, 'li[data-account-id="a"]')
  expect(row.querySelector('.usage-ring.compact')).not.toBeNull()
  expect(row.querySelector('.usage-value')?.getAttribute('stroke-dasharray')).toBe('0 100')
  expect(row.querySelector('.usage-value.usage-inner')?.getAttribute('stroke-dasharray')).toBe(
    `${'7.8 2.2 '.repeat(5)}4 6 0 70`
  )
})
