// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import type { LidStatus, PromptOutcome, Settings } from '../../src/shared/types'
import { LidNotice } from '../../src/renderer/src/components/LidNotice'
import { GeneralPage } from '../../src/renderer/src/components/settings/GeneralPage'
import { lidNoticeText, lidState, lidSummary } from '../../src/renderer/src/lid-view'
import { apply, useMoly } from '../../src/renderer/src/store'
import { setCopyPlatform } from '../../src/renderer/src/strings/t'
import { button, click, flush, mockMoly, render } from '../fixtures/dom'

const SLEEP = 1
const HIBERNATE = 2
const initial = useMoly.getState()
beforeEach(() => useMoly.setState(initial, true))
afterEach(() => setCopyPlatform('mac'))

function settings(change: Partial<Settings> = {}): Settings {
  return { ...defaultState().settings, ...change }
}

function page(
  platform: 'windows' | 'mac',
  change: Partial<Settings> = {},
  status?: LidStatus,
  mac: { allowed?: boolean; prompt?: () => Promise<PromptOutcome> } = {}
): {
  container: HTMLElement
  updateSettings: ReturnType<typeof vi.fn>
  putLidBack: ReturnType<typeof vi.fn>
  allowSleepSwitch: ReturnType<typeof vi.fn>
  removeSleepSwitch: ReturnType<typeof vi.fn>
} {
  const updateSettings = vi.fn(async () => defaultState())
  const putLidBack = vi.fn(async () => {})
  let allowed = mac.allowed ?? false
  // The permission as macOS keeps it: changed only by a prompt the author answers.
  const prompting = (after: boolean) => async (): Promise<PromptOutcome> => {
    const outcome = await (mac.prompt?.() ?? 'done')
    if (outcome === 'done') allowed = after
    return outcome
  }
  const allowSleepSwitch = vi.fn(prompting(true))
  const removeSleepSwitch = vi.fn(prompting(false))
  setCopyPlatform(platform)
  mockMoly({
    platform,
    updateSettings,
    putLidBack,
    sleepSwitchAllowed: async () => allowed,
    allowSleepSwitch,
    removeSleepSwitch
  })
  if (status) apply({ type: 'lid-status', status })
  const { container } = render(createElement(GeneralPage, { settings: settings(change) }))
  return { container, updateSettings, putLidBack, allowSleepSwitch, removeSleepSwitch }
}

const statusOf = (container: HTMLElement): Element | null =>
  container.querySelector('[role="status"]')

it('offers the lid choice with the battery warning, and saves the one picked', async () => {
  const { container, updateSettings } = page('windows')
  const menu = button(container, 'With the lid closed')
  expect(menu.textContent).toBe('Sleep, as Windows decides')
  await click(menu)
  const battery = button(container, 'Keep working, on battery too')
  expect(battery.textContent).toContain('can get hot and run its battery down')
  expect(battery.querySelector('svg.lucide-triangle-alert')).not.toBeNull()
  await click(battery)
  expect(updateSettings).toHaveBeenCalledWith({ lidClosed: 'battery' })
})

it('is dimmed with its reason while keeping awake is Off, and does not promise to hold again', () => {
  const { container } = page(
    'windows',
    { keepAwake: 'off', lidClosed: 'adapter' },
    { state: 'restored', original: { ac: SLEEP, dc: SLEEP } }
  )
  expect(button(container, 'With the lid closed').disabled).toBe(true)
  expect(container.textContent).toContain('Works only while Moly keeps the computer awake.')
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    'Lid action is back to Sleep.'
  )
})

it('says what Windows does now and what the author had, and puts it back on request', async () => {
  const { container, putLidBack } = page(
    'windows',
    { lidClosed: 'battery' },
    { state: 'holding', sources: ['ac', 'dc'], original: { ac: SLEEP, dc: HIBERNATE } }
  )
  expect(container.querySelector('[role="status"]')?.textContent).toContain(
    'Now closing the lid does nothing on the adapter and on battery, until the work ends. Your setting: Sleep on the adapter, Hibernate on battery.'
  )
  expect(container.querySelector('[role="status"] svg.lucide-laptop')).not.toBeNull()
  await click(button(container, 'Put back now'))
  expect(putLidBack).toHaveBeenCalledOnce()
})

it('says a refusal plainly, with its own glyph and no Put back now', () => {
  const { container } = page(
    'windows',
    { lidClosed: 'adapter' },
    { state: 'refused', sources: ['ac'] }
  )
  const status = container.querySelector('[role="status"]')
  expect(status?.textContent).toContain('Windows refused the change on the adapter')
  expect(status?.querySelector('svg.lucide-circle-alert')).not.toBeNull()
  expect(container.textContent).not.toContain('Put back now')
})

it('names the held lid in the orchestrator summary only while it holds', () => {
  expect(
    lidSummary({ state: 'holding', sources: ['ac'], original: { ac: SLEEP, dc: SLEEP } })
  ).toBe('Lid closed: keeps working on the adapter')
  expect(lidSummary({ state: 'refused', sources: ['ac'] })).toBeNull()
})

it('says once at start that the lid was put back after an unexpected exit', async () => {
  mockMoly({})
  apply({
    type: 'lid-put-back',
    putBack: { state: 'restored', original: { ac: SLEEP, dc: SLEEP } }
  })
  const { container } = render(createElement(LidNotice))
  expect(container.textContent).toBe(
    'Moly put Windows’ lid action back to Sleep. It was left changed when Moly closed unexpectedly.'
  )
  await click(button(container, 'Dismiss the lid notice'))
  expect(container.textContent).toBe('')

  await act(async () =>
    apply({ type: 'lid-status', status: { state: 'restored', original: { ac: SLEEP, dc: SLEEP } } })
  )
  expect(container.textContent).toBe('')
})

it('says what Moly did to Mac sleep, and names it in the summary while sleep is off', () => {
  const adapter = { keepAwake: 'agent', lidClosed: 'adapter' } as const
  expect(lidState({ state: 'sleep-off', sources: ['ac'] }, adapter)).toEqual({
    kind: 'holding',
    text: 'Now Mac sleep is off until the work ends; closing the lid does not stop it.'
  })
  expect(lidState({ state: 'sleep-on' }, adapter)?.text).toBe(
    'Mac sleep is back on. Moly switches it off again with the next work.'
  )
  expect(lidState({ state: 'needs-permission' }, adapter)?.kind).toBe('refused')
  expect(lidState({ state: 'sudo-refused' }, adapter)?.kind).toBe('refused')
  expect(lidState({ state: 'users-own' }, adapter)?.kind).toBe('restored')
  expect(lidSummary({ state: 'sleep-off', sources: ['ac', 'dc'] })).toBe(
    'Lid closed: keeps working on the adapter and on battery'
  )
  expect(lidNoticeText({ state: 'sleep-on' })).toBe(
    'Moly switched Mac sleep back on. It was left off when Moly closed unexpectedly.'
  )
})

it('on a Mac shows the row in Mac words, and the help line does not promise a closed Mac stays awake', async () => {
  const { container } = page('mac')
  await flush()
  expect(button(container, 'With the lid closed').textContent).toBe('Sleep')
  expect(container.textContent).toContain(
    'Closing the lid puts the Mac to sleep. Choose another option to keep working with it closed.'
  )
  expect(container.textContent).toContain(
    'Stops idle sleep. What closing the lid does is set below.'
  )
  expect(container.textContent).not.toContain('Windows')
  expect(container.textContent).not.toContain('stays awake only on the power adapter')
  expect(container.textContent).not.toContain('Moly may switch Mac sleep off and on')
  expect(statusOf(container)).toBeNull()
})

it('explains the one password ask while macOS asks, and stores the choice only once it is allowed', async () => {
  const ask = Promise.withResolvers<PromptOutcome>()
  const { container, updateSettings, allowSleepSwitch } = page('mac', {}, undefined, {
    prompt: () => ask.promise
  })
  await flush()
  await click(button(container, 'With the lid closed'))
  await click(button(container, 'Keep working on the power adapter'))
  expect(allowSleepSwitch).toHaveBeenCalledOnce()
  expect(statusOf(container)?.textContent).toBe(
    'To keep working with the lid closed, macOS will ask for your password once. After that Moly may switch Mac sleep off while agents work and back on after, and nothing else.'
  )
  expect(statusOf(container)?.querySelector('svg.lucide-key-round')).not.toBeNull()
  expect(button(container, 'With the lid closed').disabled).toBe(true)
  expect(updateSettings).not.toHaveBeenCalled()

  await act(async () => ask.resolve('done'))
  expect(updateSettings).toHaveBeenCalledWith({ lidClosed: 'adapter' })
  expect(statusOf(container)).toBeNull()
})

it('keeps Sleep when the author cancels the password ask', async () => {
  const { container, updateSettings } = page('mac', {}, undefined, {
    prompt: async () => 'cancelled'
  })
  await flush()
  await click(button(container, 'With the lid closed'))
  await click(button(container, 'Keep working, on battery too'))
  await flush()
  expect(updateSettings).not.toHaveBeenCalled()
  expect(statusOf(container)).toBeNull()
})

it('once allowed, stores a choice without asking and offers Remove, after which the choice offers Allow', async () => {
  const { container, updateSettings, allowSleepSwitch, removeSleepSwitch } = page(
    'mac',
    { lidClosed: 'adapter' },
    { state: 'sleep-off', sources: ['ac'] },
    { allowed: true }
  )
  await flush()
  expect(statusOf(container)?.textContent).toContain(
    'Now Mac sleep is off until the work ends; closing the lid does not stop it.'
  )
  expect(statusOf(container)?.querySelector('svg.lucide-laptop')).not.toBeNull()
  expect(button(container, 'Put back now')).toBeDefined()
  expect(container.textContent).toContain('Moly may switch Mac sleep off and on')
  expect(container.textContent).toContain('Allowed once with your password.')

  await click(button(container, 'With the lid closed'))
  await click(button(container, 'Keep working, on battery too'))
  expect(allowSleepSwitch).not.toHaveBeenCalled()
  expect(updateSettings).toHaveBeenCalledWith({ lidClosed: 'battery' })

  await click(button(container, 'Remove…'))
  await flush()
  expect(removeSleepSwitch).toHaveBeenCalledOnce()
  expect(updateSettings).toHaveBeenCalledTimes(1)
  expect(container.textContent).not.toContain('Moly may switch Mac sleep off and on')

  await act(async () => apply({ type: 'lid-status', status: { state: 'untouched' } }))
  expect(statusOf(container)?.textContent).toContain('Moly needs your permission once')
  expect(button(container, 'Allow…')).toBeDefined()
})

it('offers Allow again when sudo refuses, and Allow when the permission is missing, each with its alert glyph', async () => {
  const refused = page('mac', { lidClosed: 'adapter' }, { state: 'sudo-refused' })
  await flush()
  expect(statusOf(refused.container)?.querySelector('svg.lucide-circle-alert')).not.toBeNull()
  await click(button(refused.container, 'Allow again'))
  expect(refused.allowSleepSwitch).toHaveBeenCalledOnce()
  expect(refused.updateSettings).not.toHaveBeenCalled()
  refused.container.remove()

  const missing = page('mac', { lidClosed: 'adapter' }, { state: 'needs-permission' })
  await flush()
  expect(button(missing.container, 'Allow…')).toBeDefined()
  expect(missing.container.textContent).not.toContain('Put back now')
})
