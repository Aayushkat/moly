// @vitest-environment jsdom
import { act, createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { TaskTests } from '../../src/renderer/src/components/TaskTests'
import {
  defaultOrchestratorSettings,
  type OrchestratorSettings
} from '../../src/shared/orchestrator/state'
import { button, change, click, flush, get, mockMoly, render } from '../fixtures/dom'

async function shown(
  detected: string[],
  over: Partial<OrchestratorSettings> = {}
): Promise<{ container: HTMLElement; changed: ReturnType<typeof vi.fn> }> {
  mockMoly({ readTaskTestCommands: async () => detected })
  const changed = vi.fn()
  const settings = { ...defaultOrchestratorSettings([]), ...over }
  const { container } = render(
    createElement(TaskTests, { projectId: 'p', settings, change: changed })
  )
  await flush()
  return { container, changed }
}

async function typeAndLeave(input: HTMLInputElement, value: string): Promise<void> {
  input.focus()
  await change(input, value)
  await act(async () => input.blur())
}

it("runs only the task's tests by default and switches to all", async () => {
  const { container, changed } = await shown([])
  expect(button(container, "Only the task's").getAttribute('aria-checked')).toBe('true')
  await click(button(container, 'All'))
  expect(changed).toHaveBeenCalledWith({ testsPerTask: 'all' })
})

it('shows the detected command while the field is empty', async () => {
  const vitest = 'npm exec -- vitest related --run --passWithNoTests {files}'
  const { container } = await shown([vitest, 'go test {packages}'])
  expect(get(container, 'input').placeholder).toBe(`${vitest} · go test {packages}`)
  expect((await shown([])).container.querySelector('input')?.placeholder).toBe(
    'None found: tasks run only the typecheck'
  )
})

it("saves the author's command trimmed, and an emptied field as none", async () => {
  const { container, changed } = await shown([], { taskTestCommand: 'pytest {files}' })
  const input = get(container, 'input')
  expect(input.value).toBe('pytest {files}')
  await typeAndLeave(input, '  pytest -q {files} ')
  expect(changed).toHaveBeenLastCalledWith({ taskTestCommand: 'pytest -q {files}' })
  await typeAndLeave(input, '   ')
  expect(changed).toHaveBeenLastCalledWith({ taskTestCommand: null })
  expect(input.value).toBe('')
})
