// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { SessionSkillFlow } from '../../src/renderer/src/components/SessionSkillFlow'
import { t } from '../../src/renderer/src/strings/t'
import { button, click, mockMoly, render } from '../fixtures/dom'
import { sessionOf } from '../fixtures/session'

const turnOffSkillFlow = vi.fn(async () => {})
const session = sessionOf('s1')
const flow = { name: 'Review', skills: ['alpha', 'beta', 'gamma'] }

beforeEach(() => {
  turnOffSkillFlow.mockClear()
  mockMoly({ turnOffSkillFlow })
})

async function edit(): Promise<HTMLElement> {
  const { container } = render(createElement(SessionSkillFlow, { session, flow }))
  await click(button(container, t('work.panel.edit')))
  return container
}

async function remove(container: HTMLElement, ...names: string[]): Promise<void> {
  for (const name of names) {
    const row = [...container.querySelectorAll('li')].find((li) => li.textContent?.includes(name))
    if (!row) throw new Error(`Missing skill row: ${name}`)
    await click(button(row, t('skillFlows.remove')))
  }
}

it('turns the checks off when every skill is removed', async () => {
  const container = await edit()
  await remove(container, ...flow.skills)
  const turnOff = button(container, t('work.panel.turnOffChecks'))
  expect(turnOff.disabled).toBe(false)
  expect(container.textContent).not.toContain(t('work.panel.fixesStep'))
  expect(container.textContent).toContain(t('work.panel.offHint'))
  expect(container.textContent).not.toContain(t('work.panel.applyHint'))
  await click(turnOff)
  expect(turnOffSkillFlow).toHaveBeenCalledWith('s1')
})

it('keeps Apply when only some skills are removed', async () => {
  const container = await edit()
  await remove(container, 'alpha')
  expect(button(container, t('work.panel.apply')).disabled).toBe(false)
  expect(container.textContent).toContain(t('work.panel.fixesStep'))
  expect(container.textContent).toContain(t('work.panel.applyHint'))
  expect(container.textContent).not.toContain(t('work.panel.turnOffChecks'))
  expect(turnOffSkillFlow).not.toHaveBeenCalled()
})

it('keeps Apply disabled while the draft is unchanged', async () => {
  const container = await edit()
  expect(button(container, t('work.panel.apply')).disabled).toBe(true)
})
