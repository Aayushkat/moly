// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { SkillsScreen } from '../../src/renderer/src/components/skills/SkillsScreen'
import {
  button,
  click,
  flush,
  mockMoly,
  render,
  clickSkillsSidebar,
  openInSkillsSidebar
} from '../fixtures/dom'
import { useMoly } from '../../src/renderer/src/store'
import type { SkillActivity } from '../../src/shared/types'

const entries: SkillActivity[] = [
  { time: '2026-11-14T10:00:00.000Z', skill: 'alpha', action: 'updated', actor: 'auto-update' },
  {
    time: '2026-11-13T10:00:00.000Z',
    skill: 'beta',
    action: 'turned-on',
    actor: {
      kind: 'session',
      sessionId: 's',
      spaceId: 'work',
      projectId: 'p',
      taskId: 't',
      agent: 'claude'
    }
  },
  { time: '2026-11-12T10:00:00.000Z', skill: 'alpha', action: 'added', actor: 'user' }
]
const switchedOn: SkillActivity[] = (['claude', 'codex'] as const).map((agent) => ({
  time: '2026-11-15T10:00:00.000Z',
  skill: 'gamma',
  action: 'turned-on',
  actor: 'user',
  place: { label: 'Acme Corp', agent }
}))
const read = vi.fn()
beforeEach(() => {
  useMoly.setState({ ...useMoly.getInitialState(), skillsPage: 'library' }, true)
  read
    .mockReset()
    .mockImplementation(async (name?: string) =>
      entries.filter((entry) => !name || entry.skill === name)
    )
  mockMoly({
    readSkillActivity: read,
    readSkills: async () => ({
      presets: [],
      skillFlows: [],
      scopes: [],
      skills: [
        {
          name: 'alpha',
          description: 'Test',
          tags: [],
          source: { kind: 'folder', path: '/source' },
          addedAt: '2026-11-14'
        }
      ]
    }),
    readSkillDetail: async () => ({
      markdown: '# Test',
      formatIssues: [],
      runTokens: 25,
      long: false
    })
  })
})
it('opens the Activity page and shows time, skill, change and actor in order', async () => {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Activity')
  expect(openInSkillsSidebar(container)).toEqual(['Activity'])
  const rows = container.querySelectorAll('tbody tr')
  expect(rows).toHaveLength(3)
  expect(rows[0].textContent).toContain('alphaUpdated automaticallyMoly')
  expect(rows[1].textContent).toContain('betaTurned onClaude')
  expect(rows[1].textContent).toContain('Claude · p / t')
  expect(rows[1].querySelector('.skill-activity-session')?.getAttribute('title')).toBe(
    'work / p / t / s'
  )
  expect(rows[2].textContent).toContain('Added to the libraryYou')
  expect(rows[0].querySelector('time')?.dateTime).toBe(entries[0].time)
  expect(rows[0].querySelector('th[scope="row"]')?.getAttribute('title')).toBe('alpha')
})
it('names the place and agent so one switch does not write identical rows', async () => {
  read.mockResolvedValue([...switchedOn, ...entries])
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Activity')
  const rows = container.querySelectorAll('tbody tr')
  expect(rows[0].textContent).toContain('gammaTurned on in Acme Corp · ClaudeYou')
  expect(rows[1].textContent).toContain('gammaTurned on in Acme Corp · CodexYou')
  expect(rows[3].textContent).toContain('betaTurned onClaude')
})
it('shows only the selected skill history in the detail Activity tab', async () => {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'alpha'))
  const dialog = container.querySelector('dialog')
  if (!dialog) throw new Error('Missing details')
  await click(button(dialog, 'Activity'))
  expect(read).toHaveBeenCalledWith('alpha')
  expect(dialog.querySelectorAll('tbody tr')).toHaveLength(2)
  expect(dialog.textContent).toContain('Updated automatically')
  expect(dialog.textContent).toContain('You')
  expect(dialog.textContent).not.toContain('Turned on')
})
it('shows an empty state and a retryable load error', async () => {
  read.mockRejectedValueOnce(new Error('Cannot read activity'))
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Activity')
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Cannot read activity')
  read.mockResolvedValueOnce([])
  await click(button(container, 'Retry'))
  expect(container.textContent).toContain('No skill activity yet.')
})

it('refreshes the visible log after an automatic update and removes its listener on close', async () => {
  let receive: ((event: import('../../src/shared/types').MolyEvent) => void) | undefined
  const unsubscribe = vi.fn()
  const previous = window.moly.onEvent
  window.moly.onEvent = (listener) => {
    receive = listener
    return unsubscribe
  }
  const { ActivityView } = await import('../../src/renderer/src/components/skills/ActivityView')
  const { container, unmount } = render(createElement(ActivityView))
  await flush()
  read.mockResolvedValueOnce([{ ...entries[0], skill: 'new-skill' }])
  const { act } = await import('react')
  await act(async () =>
    receive?.({
      type: 'skill-updates',
      snapshot: {
        mode: 'auto',
        checking: false,
        lastCheck: null,
        updates: [],
        errors: [],
        results: {},
        autoUpdated: ['new-skill']
      }
    })
  )
  expect(container.textContent).toContain('new-skill')
  unmount()
  expect(unsubscribe).toHaveBeenCalledOnce()
  window.moly.onEvent = previous
})

it('shows empty detail activity without inventing history', async () => {
  read.mockResolvedValue([])
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'alpha'))
  const dialog = container.querySelector('dialog')
  if (!dialog) throw new Error('Missing details')
  await click(button(dialog, 'Activity'))
  expect(dialog.querySelectorAll('tbody tr')).toHaveLength(0)
  expect(dialog.textContent).not.toContain('Added to the libraryYou')
  expect(dialog.textContent).toContain('No skill activity yet.')
})

it.each([false, true])('shows one session note (Grok: %s)', async (grok) => {
  const { SessionNote } = await import('../../src/renderer/src/components/skills/SessionNote')
  const { container } = render(createElement(SessionNote, { grok }))
  expect(container.querySelectorAll('.skills-note')).toHaveLength(1)
  expect(container.textContent).toContain(grok ? 'next message' : 'Running sessions')
})
