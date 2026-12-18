// @vitest-environment jsdom
import { act, createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { FullRunCommand } from '../../src/renderer/src/components/FullRunCommand'
import { defaultOrchestratorSettings } from '../../src/shared/orchestrator/state'
import { change, flush, get, mockMoly, render } from '../fixtures/dom'

async function shown(
  detected: string[],
  fullRunCommand: string | null = null
): Promise<{ container: HTMLElement; changed: ReturnType<typeof vi.fn> }> {
  mockMoly({ readFullRunSteps: async () => detected })
  const changed = vi.fn()
  const settings = { ...defaultOrchestratorSettings([]), fullRunCommand }
  const { container } = render(
    createElement(FullRunCommand, { projectId: 'p', settings, change: changed })
  )
  await flush()
  return { container, changed }
}

it('shows what the run will run, or why there is nothing to run', async () => {
  expect(get((await shown(['npm run test', 'npm run build'])).container, 'input').placeholder).toBe(
    'npm run test · npm run build'
  )
  expect(get((await shown([])).container, 'input').placeholder).toBe(
    'Nothing to run: no package.json, or no test, build or e2e script in it'
  )
})

it("saves the author's command trimmed", async () => {
  const { container, changed } = await shown([])
  const input = get(container, 'input')
  input.focus()
  await change(input, ' pytest -q ')
  await act(async () => input.blur())
  expect(changed).toHaveBeenCalledWith({ fullRunCommand: 'pytest -q' })
})
