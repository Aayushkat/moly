// @vitest-environment jsdom
import { act, createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { SetupCommand } from '../../src/renderer/src/components/SetupCommand'
import {
  defaultOrchestratorSettings,
  type OrchestratorSettings
} from '../../src/shared/orchestrator/state'
import { change, flush, get, mockMoly, render } from '../fixtures/dom'

async function shown(
  detected: string | null,
  over: Partial<OrchestratorSettings> = {}
): Promise<{ input: HTMLInputElement; changed: ReturnType<typeof vi.fn> }> {
  mockMoly({ readSetupCommand: async () => detected })
  const changed = vi.fn()
  const settings = { ...defaultOrchestratorSettings([]), ...over }
  const { container } = render(
    createElement(SetupCommand, { projectId: 'p', settings, change: changed })
  )
  await flush()
  return { input: get(container, 'input'), changed }
}

async function typeAndLeave(input: HTMLInputElement, value: string): Promise<void> {
  input.focus()
  await change(input, value)
  await act(async () => input.blur())
}

it('shows the detected setup command while the field is empty, or that none was found', async () => {
  expect((await shown('npm ci')).input.placeholder).toBe('npm ci')
  expect((await shown(null)).input.placeholder).toBe(
    'None found: tasks start without installing anything'
  )
})

it("saves the author's command trimmed, and a cleared field as the detected one", async () => {
  const { input, changed } = await shown('npm ci', { setupCommand: 'npm install' })
  expect(input.value).toBe('npm install')
  await typeAndLeave(input, ' pnpm install ')
  expect(changed).toHaveBeenLastCalledWith({ setupCommand: 'pnpm install' })
  await typeAndLeave(input, '  ')
  expect(changed).toHaveBeenLastCalledWith({ setupCommand: null })
  expect(input.value).toBe('')
})
