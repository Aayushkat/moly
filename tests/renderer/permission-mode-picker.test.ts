// @vitest-environment jsdom
import { act, createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { PermissionModePicker } from '../../src/renderer/src/components/PermissionModePicker'
import { AGENT_KINDS, EMPTY_IDENTITY, PERMISSION_POLICIES } from '../../src/shared/types'
import { agentName } from '../../src/renderer/src/format'
import { t } from '../../src/renderer/src/strings/t'
import { button, click, render } from '../fixtures/dom'

const WITH_GROK = { ...EMPTY_IDENTITY, grokAccountId: 'g1' }

it.each(PERMISSION_POLICIES)('shows %s and what it does on each agent', (policy) => {
  const { container } = render(
    createElement(PermissionModePicker, {
      value: policy,
      identities: [WITH_GROK],
      onSelect: vi.fn()
    })
  )
  expect(
    container.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute('aria-label')
  ).toBe(t(`permissionModes.${policy}.name`))
  for (const agent of AGENT_KINDS)
    expect(container.textContent).toContain(
      t('settings.permissionsAgentLine', {
        agent: agentName(agent),
        line: t(`permissionModes.${policy}.${agent}`)
      })
    )
})

it('the Grok line shows with a Grok account in the space or a project override and not without one', () => {
  const line = t('settings.permissionsAgentLine', {
    agent: agentName('grok'),
    line: t('permissionModes.ask.grok')
  })
  const picker = (...identities: (typeof EMPTY_IDENTITY)[]): string =>
    render(createElement(PermissionModePicker, { value: 'ask', identities, onSelect: vi.fn() }))
      .container.textContent ?? ''
  expect(picker(WITH_GROK)).toContain(line)
  expect(picker(EMPTY_IDENTITY, WITH_GROK)).toContain(line)
  expect(picker(EMPTY_IDENTITY)).not.toContain(line)
  expect(picker(EMPTY_IDENTITY)).toContain(t('permissionModes.ask.codex'))
})

it('says Codex may give up on sandbox-blocked commands, and Full access keeps the sandbox', () => {
  expect(t('permissionModes.approve-for-me.codex')).toContain(
    'Codex may give up on commands the sandbox blocks, including network commands, instead of sending them for review. Full access lets network commands run, in the same sandbox.'
  )
  expect(t('permissionModes.full.codex')).toBe(
    'Never asks. Edits and commands run in a sandbox that writes only to the worktree and temp folders, with network access.'
  )
  expect(t('permissionModes.approve-for-me.description')).toContain('Codex may give up')
})

function radios(container: HTMLElement): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>('[role="radiogroup"] [role="radio"]')]
}

it('lists the four modes as radios in order with descriptions and selects each one', async () => {
  const onSelect = vi.fn()
  const { container } = render(
    createElement(PermissionModePicker, {
      value: 'approve-for-me',
      identities: [EMPTY_IDENTITY],
      onSelect
    })
  )
  expect(container.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe(
    t('settings.permissions')
  )
  const options = radios(container)
  expect(options.map((option) => option.getAttribute('aria-label'))).toEqual(
    PERMISSION_POLICIES.map((policy) => t(`permissionModes.${policy}.name`))
  )
  expect(options.map((option) => option.getAttribute('aria-checked'))).toEqual([
    'false',
    'false',
    'true',
    'false'
  ])
  expect(
    options.map(
      (option) =>
        document.getElementById(option.getAttribute('aria-describedby') ?? '')?.textContent
    )
  ).toEqual(PERMISSION_POLICIES.map((policy) => t(`permissionModes.${policy}.description`)))
  await click(button(container, t('permissionModes.approve-for-me.name')))
  expect(onSelect).not.toHaveBeenCalled()
  for (const policy of PERMISSION_POLICIES.filter((policy) => policy !== 'approve-for-me')) {
    await click(button(container, t(`permissionModes.${policy}.name`)))
    expect(onSelect).toHaveBeenLastCalledWith(policy)
  }
})

it.each([
  ['approve-for-me', 'ArrowDown', 'full'],
  ['approve-for-me', 'ArrowRight', 'full'],
  ['approve-for-me', 'ArrowUp', 'accept-edits'],
  ['approve-for-me', 'ArrowLeft', 'accept-edits'],
  ['full', 'ArrowDown', 'ask'],
  ['ask', 'ArrowUp', 'full']
] as const)('from %s, %s selects and focuses %s', (value, key, policy) => {
  const onSelect = vi.fn()
  const { container } = render(
    createElement(PermissionModePicker, { value, identities: [EMPTY_IDENTITY], onSelect })
  )
  act(() => {
    button(container, t(`permissionModes.${value}.name`)).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true })
    )
  })
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(policy)
  expect(document.activeElement).toBe(button(container, t(`permissionModes.${policy}.name`)))
})

it('the Grok lines say that commands are asked in Ask and Accept edits and approved in Full', () => {
  expect(t('permissionModes.ask.grok')).toContain('each command')
  expect(t('permissionModes.accept-edits.grok')).toContain('Asks before each command')
  expect(t('permissionModes.full.grok')).toContain('commands, and edits anywhere')
})
