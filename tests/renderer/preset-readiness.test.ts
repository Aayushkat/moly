import { describe, expect, it } from 'vitest'
import {
  newSessionPreset,
  newSessionTargetIds,
  newTaskPresets,
  presetReadiness,
  spaceFolders
} from '../../src/renderer/src/preset-readiness'
import { t } from '../../src/renderer/src/strings/t'
import type { SkillFlow, SkillsSnapshot } from '../../src/shared/types'
import { target } from '../fixtures/skills'

const library = [{ name: 'alpha' }, { name: 'beta' }]
const preset = { skills: ['alpha', 'beta'] }
const snapshot: Pick<SkillsSnapshot, 'scopes'> = {
  scopes: [
    {
      scope: { kind: 'base' },
      label: 'All spaces',
      targets: [
        target('base:claude', 'claude', '/base/claude', { alpha: 'current', beta: 'current' }),
        target('base:grok', 'grok', '/base/grok')
      ]
    },
    {
      scope: { kind: 'space', spaceId: 'work' },
      label: 'Work',
      targets: [
        target('work:claude', 'claude', '/work/claude', { alpha: 'current' }),
        target('work:codex', 'codex', '/work/codex', { alpha: 'outdated' }),
        target('work:grok', 'grok', '/work/grok')
      ]
    },
    {
      scope: { kind: 'space', spaceId: 'pet' },
      label: 'Pet',
      targets: [target('pet:grok', 'grok', '/pet/grok')]
    }
  ]
}

it('reads a space from its own Claude and Codex folders', () => {
  const work = spaceFolders(snapshot, 'work')
  expect(work.followsAll).toBe(false)
  expect(work.folders.map(({ id }) => id)).toEqual(['work:claude', 'work:codex'])
  expect(presetReadiness(preset, library, work.folders)).toEqual({ kind: 'off', skills: ['beta'] })
})

it('reads a space that follows All spaces from All spaces, not its Grok folder', () => {
  const pet = spaceFolders(snapshot, 'pet')
  expect(pet).toEqual({
    folders: [snapshot.scopes[0].targets[0]],
    followsAll: true,
    label: 'All spaces'
  })
  expect(presetReadiness(preset, library, pet.folders)).toEqual({ kind: 'ready' })
})

it('counts a skill as off until every folder of the place has it', () => {
  const folders = [
    target('a', 'claude', '/a', { alpha: 'edited' }),
    target('b', 'codex', '/b', { alpha: 'foreign' })
  ]
  expect(presetReadiness({ skills: ['alpha'] }, library, folders)).toEqual({
    kind: 'off',
    skills: ['alpha']
  })
})

it('names steps deleted from the library before steps that are off', () => {
  expect(presetReadiness({ skills: ['gone', 'beta'] }, library, [])).toEqual({
    kind: 'missing',
    skills: ['gone']
  })
})

it('has no readiness without a preset', () => {
  expect(presetReadiness(undefined, library, [])).toEqual({ kind: 'none' })
})

it('turns a new-session preset on in every space folder and in All spaces for its followers', () => {
  expect(newSessionTargetIds(snapshot)).toEqual([
    'work:claude',
    'work:codex',
    'work:grok',
    'pet:grok',
    'base:claude'
  ])
})

const flows: SkillFlow[] = [
  { id: 'code', name: 'Build', skills: ['alpha'], kind: 'code' },
  { id: 'plan', name: 'Plan review', skills: ['beta'], kind: 'plan' }
]

it('runs a stored new-session preset only when it is a code preset', () => {
  expect(newSessionPreset(flows, 'code')).toEqual({ flow: flows[0], warning: null })
  expect(newSessionPreset(flows, null)).toEqual({ flow: undefined, warning: null })
  expect(newSessionPreset(flows, 'plan')).toEqual({
    flow: undefined,
    warning: t('orchestrator.checks.wrongKind.code', { name: 'Plan review' })
  })
  expect(newSessionPreset(flows, 'deleted')).toEqual({
    flow: undefined,
    warning: t('skillFlows.places.gone')
  })
})

describe('new task presets', () => {
  const skills = [{ name: 'alpha' }, { name: 'beta' }] as SkillsSnapshot['skills']
  const withFlows = (skillFlows: SkillFlow[]): Parameters<typeof newTaskPresets>[0] => ({
    ...snapshot,
    skills,
    skillFlows
  })
  const all: SkillFlow[] = [
    { id: 'both', name: 'Both', skills: ['alpha', 'beta'], kind: 'code' },
    { id: 'gone', name: 'Gone', skills: ['alpha', 'deleted'], kind: 'code' },
    flows[1]
  ]

  it('lists only code presets with their state for the agent in the space', () => {
    const { choices } = newTaskPresets(withFlows(all), 'work', 'claude', null, undefined)
    expect(
      choices.map(({ value, readiness, disabled }) => [value, readiness?.kind, disabled])
    ).toEqual([
      ['both', 'off', false],
      ['gone', 'missing', true],
      [null, 'none', undefined]
    ])
    expect(choices[0].line).toBe('beta is off in Work · Moly turns it on when the task starts')
    expect(choices[1].line).toBe("deleted was deleted from the library · can't run")
    expect(choices[1].tag).toBe('disabled')
    expect(choices[2].line).toBe('No checks after the work')
  })

  it('reads the folder of the chosen agent only', () => {
    const only = withFlows([{ id: 'a', name: 'A', skills: ['alpha'], kind: 'code' }])
    const scopes = only.scopes.map((entry) => ({
      ...entry,
      targets: entry.targets.map((folder) =>
        folder.id === 'work:codex' ? { ...folder, states: {} } : folder
      )
    }))
    const ready = newTaskPresets({ ...only, scopes }, 'work', 'claude', null, undefined)
    const off = newTaskPresets({ ...only, scopes }, 'work', 'codex', null, undefined)
    expect(ready.choices[0].readiness).toEqual({ kind: 'ready' })
    expect(off.choices[0].readiness).toEqual({ kind: 'off', skills: ['alpha'] })
  })

  it('names All spaces for a space that follows it', () => {
    const gamma = withFlows([{ id: 'g', name: 'G', skills: ['gamma'], kind: 'code' }])
    const { choices } = newTaskPresets(
      { ...gamma, skills: [...skills, { name: 'gamma' }] as SkillsSnapshot['skills'] },
      'pet',
      'claude',
      null,
      undefined
    )
    expect(choices[0].line).toBe(
      'gamma is off in All spaces · Moly turns it on when the task starts'
    )
  })

  it('starts with the default when it can run and tags it', () => {
    const presets = newTaskPresets(withFlows(all), 'work', 'claude', 'both', undefined)
    expect(presets.value).toBe('both')
    expect(presets.choices.map((choice) => choice.tag)).toEqual(['default', 'disabled', undefined])
    expect(newTaskPresets(withFlows(all), 'work', 'claude', null, undefined).choices[2].tag).toBe(
      'default'
    )
  })

  it.each([['deleted'], ['plan'], ['gone']])('starts as None when the default is %s', (id) => {
    expect(newTaskPresets(withFlows(all), 'work', 'claude', id, undefined).value).toBeNull()
  })

  it('keeps a pick over the default, and None as a pick', () => {
    expect(newTaskPresets(withFlows(all), 'work', 'claude', 'both', null).value).toBeNull()
    expect(newTaskPresets(withFlows(all), 'work', 'claude', null, 'both').value).toBe('both')
  })
})
