// @vitest-environment jsdom
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SkillsScreen } from '../../src/renderer/src/components/skills/SkillsScreen'
import type { SkillUsage, SkillsSnapshot } from '../../src/shared/types'
import {
  button,
  click,
  flush,
  mockMoly,
  render,
  clickSkillsSidebar,
  openInSkillsSidebar,
  stubResizeObserver
} from '../fixtures/dom'
import { skillsScanCache } from '../../src/main/skills/scan-cache'
import { OLD_SHAPE_SCOPES, target, tempRoot } from '../fixtures/skills'
import { useMoly } from '../../src/renderer/src/store'

function snapshot(description: string): SkillsSnapshot {
  return {
    presets: [],
    skillFlows: [],
    packs: [],
    packErrors: [],
    scopes: [],
    skills: [
      {
        name: 'alpha',
        description,
        tags: [],
        source: { kind: 'folder', path: '/source/alpha' },
        addedAt: '2026-11-14T00:00:00.000Z'
      }
    ]
  }
}
const cached = snapshot('Seen last time')
const fresh = snapshot('Seen now')
const withScope: SkillsSnapshot = {
  ...fresh,
  scopes: [
    {
      scope: { kind: 'base' },
      label: 'Base',
      targets: [target('base:claude', 'claude', '/s')]
    }
  ]
}

beforeEach(() => {
  stubResizeObserver()
  useMoly.setState(
    { ...useMoly.getInitialState(), settingsView: 'config', skillsPage: 'library' },
    true
  )
})
afterEach(() => act(() => useMoly.setState(useMoly.getInitialState(), true)))

it('shows the cached scan at once with an Updating line until the refresh ends', async () => {
  const scan = Promise.withResolvers<SkillsSnapshot>()
  mockMoly({ readSkillsCache: async () => cached, refreshSkills: () => scan.promise })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(container.textContent).toContain('Seen last time')
  expect(container.textContent).toContain('Updating… showing what Moly saw last time')
  expect(container.textContent).not.toContain('Loading skills…')
  await act(async () => scan.resolve(fresh))
  expect(container.textContent).toContain('Seen now')
  expect(container.textContent).not.toContain('Seen last time')
  expect(container.textContent).not.toContain('Updating…')
})

it('shows a loading line on the very first open and the scan when it ends', async () => {
  const scan = Promise.withResolvers<SkillsSnapshot>()
  mockMoly({ readSkillsCache: async () => null, refreshSkills: () => scan.promise })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(container.textContent).toContain('Loading skills…')
  await act(async () => scan.resolve(fresh))
  expect(container.textContent).toContain('Seen now')
  expect(container.textContent).not.toContain('Loading skills…')
})

it('does not let a late cache replace a finished scan', async () => {
  const cache = Promise.withResolvers<SkillsSnapshot | null>()
  mockMoly({ readSkillsCache: () => cache.promise, refreshSkills: async () => fresh })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await act(async () => cache.resolve(cached))
  expect(container.textContent).toContain('Seen now')
  expect(container.textContent).not.toContain('Seen last time')
})

it('keeps the cached view when the refresh fails and retries from the line', async () => {
  const refreshSkills = vi
    .fn<() => Promise<SkillsSnapshot>>()
    .mockRejectedValueOnce(new Error('scan broke'))
    .mockResolvedValueOnce(fresh)
  mockMoly({ readSkillsCache: async () => cached, refreshSkills })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(container.textContent).toContain('scan broke')
  expect(container.textContent).toContain('Seen last time')
  expect(container.textContent).not.toContain('Updating…')
  await click(button(container, 'Retry'))
  expect(refreshSkills).toHaveBeenCalledTimes(2)
  expect(container.textContent).toContain('Seen now')
  expect(container.textContent).not.toContain('scan broke')
})

it('keeps the open page and dialog when the refresh lands', async () => {
  const scan = Promise.withResolvers<SkillsSnapshot>()
  mockMoly({
    readSkillsCache: async () => cached,
    refreshSkills: () => scan.promise,
    readSkillActivity: async () => []
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Activity')
  await clickSkillsSidebar(container, 'New preset')
  expect(container.querySelector('dialog')?.open).toBe(true)
  await act(async () => scan.resolve(fresh))
  expect(openInSkillsSidebar(container)).toEqual(['Activity'])
  expect(container.querySelector('dialog')?.open).toBe(true)
  expect(container.textContent).not.toContain('Updating…')
})

it('does not blank the scope page when the cache on disk has the old target shape', async () => {
  const file = join(tempRoot('skills-open'), 'skills-scan.json')
  const old = { ...cached, scopes: OLD_SHAPE_SCOPES }
  await writeFile(file, JSON.stringify({ version: 1, snapshot: old }))
  const cache = skillsScanCache({
    file: () => file,
    scan: async () => fresh,
    onOpen: () => undefined
  })
  const onDisk = await cache.cached()
  const scan = Promise.withResolvers<SkillsSnapshot>()
  mockMoly({ readSkillsCache: async () => onDisk, refreshSkills: () => scan.promise })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(container.textContent).toContain('Loading skills…')
  await act(async () => scan.resolve(withScope))
  await click(button(container, 'Base'))
  expect(container.textContent).toContain('Seen now')
})

const usage: SkillUsage = { skills: [], days: [], projects: [] }

it('shows Reading history on the first read of Claude history until it ends', async () => {
  const read = Promise.withResolvers<SkillUsage>()
  mockMoly({
    readSkillsCache: async () => cached,
    readSkillUsageCache: async () => null,
    refreshSkillUsage: () => read.promise
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(container.textContent).toContain(
    'Reading history… skill use is counted from Claude history'
  )
  await act(async () => read.resolve(usage))
  expect(container.textContent).not.toContain('Reading history…')
})

it('reads only new history in the background once a read has finished before', async () => {
  const refreshSkillUsage = vi.fn(async () => usage)
  mockMoly({ readSkillsCache: async () => cached, refreshSkillUsage })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(refreshSkillUsage).toHaveBeenCalledOnce()
  expect(container.textContent).not.toContain('Reading history…')
})

it('says when Claude history could not be read', async () => {
  mockMoly({
    readSkillsCache: async () => cached,
    readSkillUsageCache: async () => null,
    refreshSkillUsage: async () => {
      throw new Error('history broke')
    }
  })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(container.textContent).toContain('history broke')
  expect(container.textContent).not.toContain('Reading history…')
})
