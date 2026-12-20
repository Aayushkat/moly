// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { LocalMergeFixLine } from '../../src/renderer/src/components/LocalMergeFixLine'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type { ClashTrail, Session, Task } from '../../src/shared/types'
import { button, click, flush, mockMoly, render } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const api = { stopLocalMergeFix: vi.fn(async () => {}) }

beforeEach(() => {
  api.stopLocalMergeFix.mockClear()
  mockMoly(api)
  useMoly.setState(useMoly.getInitialState(), true)
})

const FILES = Array.from({ length: 12 }, (_, index) => `src/f${index}.ts`)

function clashTask(clash: Partial<ClashTrail> = {}): Task {
  return taskOf('t', {
    localMerge: {
      refused: {
        kind: 'clash',
        files: FILES,
        tip: 'a',
        clash: { sessionId: 's', fixTurns: 1, fixing: true, ...clash }
      }
    }
  })
}

function line(session: Session, task = clashTask()): HTMLElement {
  return render(createElement(LocalMergeFixLine, { session, task })).container
}

it('shows one line with the file count while the session fixes the clash, and Stop stops it', async () => {
  const container = line(sessionOf('s', { taskId: 't', status: 'running' }))
  expect(container.textContent).toBe('Fixing a clash with newer changes · 12 files' + 'Stop')
  expect(container.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toBe(
    t('status.running')
  )
  await click(button(container, 'Stop'))
  await flush()
  expect(api.stopLocalMergeFix).toHaveBeenCalledWith('t')
})

it('shows under the fixing session only, not under another session of the task', () => {
  const task = clashTask()
  const shown = ['s', 'other'].map(
    (id) => line(sessionOf(id, { taskId: 't', status: 'running' }), task).textContent
  )
  expect(shown).toEqual([expect.stringContaining('Fixing a clash'), ''])
})

it('shows while a fix waits for its turn to start, and not once the fix is over', () => {
  const idle = sessionOf('s', { taskId: 't', status: 'idle' })
  expect(line(idle).textContent).toContain('Fixing a clash')
  expect(line(idle, clashTask({ fixing: undefined })).textContent).toBe('')
})
