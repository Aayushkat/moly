// @vitest-environment jsdom
import { createElement, useEffect } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useMenuSkills } from '../../src/renderer/src/use-menu-skills'
import type { MenuPlace } from '../../src/renderer/src/skill-menu'
import { useMoly } from '../../src/renderer/src/store'
import type { SkillsSnapshot, SkillUsage } from '../../src/shared/types'
import { flush, mockMoly, render } from '../fixtures/dom'

const place: MenuPlace = { agent: 'claude', projectId: null, spaceId: null }
const directory = { spaces: [], projects: [] }
const snapshot: SkillsSnapshot = {
  presets: [],
  skillFlows: [],
  packs: [],
  packErrors: [],
  skills: [
    {
      name: 'alpha',
      description: 'First',
      tags: [],
      source: { kind: 'folder', path: '/a' },
      addedAt: '2026-11-14T00:00:00.000Z'
    }
  ],
  scopes: [
    {
      scope: { kind: 'base' },
      label: 'base',
      targets: [
        {
          id: 'base:claude',
          vendor: 'claude',
          skillsDir: '/skills',
          states: { alpha: 'current' },
          links: {},
          foreign: [],
          suites: [],
          synced: [],
          legacy: []
        }
      ]
    }
  ]
}
const usage: SkillUsage = { skills: [], days: [], projects: [] }

const seen: { current: ReturnType<typeof useMenuSkills> } = { current: null }
function Probe(): null {
  const skills = useMenuSkills('s1', place, directory)
  useEffect(() => {
    seen.current = skills
  })
  return null
}

beforeEach(() => {
  seen.current = null
  useMoly.setState({ actionErrors: {} })
})

it('builds the list from the saved caches and plugins only, never a scan', async () => {
  const readSkills = vi.fn()
  const refreshSkills = vi.fn()
  const readSkillsCache = vi.fn()
  mockMoly({
    peekSkillsCache: async () => snapshot,
    readSkillUsageCache: async () => usage,
    readSkills,
    refreshSkills,
    readSkillsCache
  })
  render(createElement(Probe))
  expect(seen.current).toBeNull()
  await flush()
  expect(seen.current).toMatchObject([{ name: 'alpha', description: 'First', calls: 0 }])
  expect(readSkills).not.toHaveBeenCalled()
  expect(readSkillsCache).not.toHaveBeenCalled()
})

it('lists nothing when no scan has been saved yet', async () => {
  mockMoly({})
  render(createElement(Probe))
  await flush()
  expect(seen.current).toEqual([])
})

it('says the skills could not be read and lists nothing', async () => {
  mockMoly({ peekSkillsCache: async () => Promise.reject(new Error('disk')) })
  render(createElement(Probe))
  await flush()
  expect(seen.current).toEqual([])
  expect(useMoly.getState().actionErrors.s1).toBe('Could not load skills. Try again.')
})
