import { flowsOfKind } from '../../shared/skill-flows'
import type { AgentKind, SkillFlow, SkillsSnapshot, SkillsTarget } from '../../shared/types'
import type { Choice } from './choice'
import type { Readiness } from './readiness'
import { managed } from './components/skills/view-model'
import { plural, t } from './strings/t'

// A step gone from the library outranks one that is only off: turning skills on cannot fix it.
export function presetReadiness(
  preset: Pick<SkillFlow, 'skills'> | undefined,
  librarySkills: readonly { name: string }[],
  folders: readonly SkillsTarget[]
): Readiness {
  if (!preset) return { kind: 'none' }
  const library = new Set(librarySkills.map((skill) => skill.name))
  const missing = preset.skills.filter((name) => !library.has(name))
  if (missing.length) return { kind: 'missing', skills: missing }
  const off = preset.skills.filter(
    (name) => !folders.every((folder) => managed(folder.states[name]))
  )
  return off.length ? { kind: 'off', skills: off } : { kind: 'ready' }
}

export function readinessLabel(readiness: Readiness): string {
  if (readiness.kind === 'ready') return t('skillFlows.places.ready')
  if (readiness.kind === 'none') return t('skillFlows.none')
  return plural(`skillFlows.places.${readiness.kind}`, readiness.skills.length, {
    skills: readiness.skills.join(', ')
  })
}

export interface SpaceFolders {
  folders: SkillsTarget[]
  followsAll: boolean
  label: string
}

const agentFolders = (targets: readonly SkillsTarget[]): SkillsTarget[] =>
  targets.filter((target) => target.vendor !== 'grok')

// A space that follows All spaces keeps only Grok folders of its own; its Claude and Codex read
// All spaces' folders.
export function spaceFolders(
  snapshot: Pick<SkillsSnapshot, 'scopes'>,
  spaceId: string
): SpaceFolders {
  const own = snapshot.scopes.find(
    ({ scope }) => scope.kind === 'space' && scope.spaceId === spaceId
  )
  const folders = agentFolders(own?.targets ?? [])
  if (own && folders.length) return { folders, followsAll: false, label: own.label }
  const base = snapshot.scopes.find(({ scope }) => scope.kind === 'base')
  return { folders: agentFolders(base?.targets ?? []), followsAll: true, label: base?.label ?? '' }
}

// Every folder a new-session preset turns its skills on in: each space's own, and All spaces'
// for the spaces that follow it.
export function newSessionTargetIds(snapshot: Pick<SkillsSnapshot, 'scopes'>): string[] {
  const spaces = snapshot.scopes.filter(({ scope }) => scope.kind === 'space')
  const followers = spaces.some(({ targets }) => agentFolders(targets).length === 0)
  const base = snapshot.scopes.find(({ scope }) => scope.kind === 'base')
  return [
    ...spaces.flatMap(({ targets }) => targets),
    ...(followers ? agentFolders(base?.targets ?? []) : [])
  ].map((target) => target.id)
}

// The new-session preset as it will run: a stored id that is gone or not a code preset runs
// nothing, and the warning says why.
export function newSessionPreset(
  flows: readonly SkillFlow[],
  id: string | null
): { flow: SkillFlow | undefined; warning: string | null } {
  const flow = flowsOfKind(flows, 'code').find((entry) => entry.id === id)
  if (flow || id === null) return { flow, warning: null }
  const other = flows.find((entry) => entry.id === id)
  return {
    flow: undefined,
    warning: other
      ? t('orchestrator.checks.wrongKind.code', { name: other.name })
      : t('skillFlows.places.gone')
  }
}

function presetLine(flow: SkillFlow, readiness: Readiness, space: string): string {
  switch (readiness.kind) {
    case 'off':
      return plural('newTask.presetOff', readiness.skills.length, {
        skills: readiness.skills.join(', '),
        space
      })
    case 'missing':
      return plural('newTask.presetMissing', readiness.skills.length, {
        skills: readiness.skills.join(', ')
      })
    case 'ready':
    case 'none':
      return [...flow.skills, t('skillFlows.fixesStep')].join(' → ')
  }
}

export interface NewTaskPresets {
  choices: Choice<string | null>[]
  value: string | null
}

// A default that is gone, of another kind or missing a step starts as None, and so does a pick
// that has gone stale.
export function newTaskPresets(
  snapshot: Pick<SkillsSnapshot, 'skillFlows' | 'skills' | 'scopes'>,
  spaceId: string,
  agent: AgentKind,
  defaultId: string | null,
  picked: string | null | undefined
): NewTaskPresets {
  const { folders, label: space } = spaceFolders(snapshot, spaceId)
  const agentFolder = folders.filter((folder) => folder.vendor === agent)
  const choices: Choice<string | null>[] = [
    ...flowsOfKind(snapshot.skillFlows, 'code').map((flow): Choice<string | null> => {
      const readiness = presetReadiness(flow, snapshot.skills, agentFolder)
      const disabled = readiness.kind === 'missing'
      return {
        value: flow.id,
        label: flow.name,
        line: presetLine(flow, readiness, space),
        readiness,
        disabled,
        ...(disabled
          ? { tag: t('newTask.presetDisabled') }
          : flow.id === defaultId
            ? { tag: t('newTask.presetDefault') }
            : {})
      }
    }),
    {
      value: null,
      label: t('skillFlows.none'),
      line: t('newTask.presetNone'),
      readiness: { kind: 'none' },
      ...(defaultId === null ? { tag: t('newTask.presetDefault') } : {})
    }
  ]
  const wanted = picked === undefined ? defaultId : picked
  const value = choices.some((choice) => choice.value === wanted && !choice.disabled)
    ? wanted
    : null
  return { choices, value }
}
