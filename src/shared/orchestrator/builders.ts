import { t } from '../../renderer/src/strings/t'
import type { AgentKind } from '../types'

export const COMPLEXITY_MAX = 10
export const LEVELS_MAX = 5

// The agent a task builds or a goal is planned on; null keeps the agent's own model or effort.
export interface Run {
  agent: AgentKind
  model: string | null
  effort: string | null
}

// A level builds every complexity above the level before it, up to upTo.
export interface Level extends Run {
  upTo: number
}

// Levels go from the weakest to the strongest, and the last builds up to COMPLEXITY_MAX.
export interface WhoBuilds {
  levels: Level[]
  planner: Run
}

export const CODEX_RUN: Run = { agent: 'codex', model: null, effort: null }
export const SONNET_RUN: Run = { agent: 'claude', model: 'sonnet', effort: null }
export const OPUS_RUN: Run = { agent: 'claude', model: 'opus', effort: null }
export const FABLE_RUN: Run = { agent: 'claude', model: 'fable', effort: null }

const DEFAULT_WHO_BUILDS: WhoBuilds = {
  levels: [
    { ...CODEX_RUN, upTo: 4 },
    { ...SONNET_RUN, upTo: 6 },
    { ...OPUS_RUN, upTo: COMPLEXITY_MAX }
  ],
  planner: OPUS_RUN
}

export function sameRun(a: Run, b: Run): boolean {
  return a.agent === b.agent && a.model === b.model && a.effort === b.effort
}

export function runOf({ agent, model, effort }: Run): Run {
  return { agent, model, effort }
}

// The three levels and Opus planning. A space with one agent starts every level and the planner on
// it: a run of another agent takes the nearest stronger run of that agent, else its own model, and
// levels that end up the same are joined into one.
export function defaultWhoBuilds(agents: readonly AgentKind[]): WhoBuilds {
  const [only] = agents
  if (agents.length !== 1 || only === undefined) return structuredClone(DEFAULT_WHO_BUILDS)
  const { levels: named, planner } = DEFAULT_WHO_BUILDS
  const onOnly = (run: Run, i: number): Run =>
    runOf(
      [run, ...named.slice(i + 1)].find(({ agent }) => agent === only) ?? {
        agent: only,
        model: null,
        effort: null
      }
    )
  const levels = named.map((level, i) => ({ ...onOnly(level, i), upTo: level.upTo }))
  return {
    levels: levels.filter((level, i) => !levels[i + 1] || !sameRun(level, levels[i + 1])),
    planner: onOnly(planner, named.length)
  }
}

// 1 to LEVELS_MAX levels whose ranges are not empty and cover 1 to COMPLEXITY_MAX without gaps.
export function validLevels(levels: readonly Level[]): boolean {
  return (
    levels.length >= 1 &&
    levels.length <= LEVELS_MAX &&
    levels.every(
      ({ upTo }, i) => Number.isInteger(upTo) && upTo > (i === 0 ? 0 : levels[i - 1].upTo)
    ) &&
    levels[levels.length - 1].upTo === COMPLEXITY_MAX
  )
}

function levelIndexFor(complexity: number, levels: readonly Level[]): number {
  const index = levels.findIndex(({ upTo }) => complexity <= upTo)
  return index === -1 ? levels.length - 1 : index
}

export function levelFor(complexity: number, levels: readonly Level[]): Level {
  return levels[levelIndexFor(complexity, levels)]
}

export function levelRanges(
  levels: readonly Level[]
): { level: Level; from: number; to: number }[] {
  return levels.map((level, i) => ({
    level,
    from: i === 0 ? 1 : levels[i - 1].upTo + 1,
    to: level.upTo
  }))
}

// The values the border above a level can take, so it and the level above keep one complexity at least.
export function borderBounds(
  levels: readonly Level[],
  index: number
): { min: number; max: number } {
  return { min: index === 0 ? 1 : levels[index - 1].upTo + 1, max: levels[index + 1].upTo - 1 }
}

// Moves the border above a level that has one; the level above widens or narrows to meet it.
export function moveBorder(levels: readonly Level[], index: number, upTo: number): Level[] {
  if (index < 0 || index >= levels.length - 1) return [...levels]
  const { min, max } = borderBounds(levels, index)
  const border = Math.min(max, Math.max(min, Math.round(upTo)))
  return levels.map((level, i) => (i === index ? { ...level, upTo: border } : level))
}

// Splits the widest range in two: a copy of its level takes the lower half and the level the upper.
export function addLevel(levels: readonly Level[]): Level[] {
  if (levels.length >= LEVELS_MAX) return [...levels]
  const ranges = levelRanges(levels)
  const widest = ranges.reduce((best, range) =>
    range.to - range.from >= best.to - best.from ? range : best
  )
  const at = ranges.indexOf(widest)
  const lowerTo = widest.from + Math.floor((widest.to - widest.from + 1) / 2) - 1
  return [...levels.slice(0, at), { ...widest.level, upTo: lowerTo }, ...levels.slice(at)]
}

// Gives a level another run and keeps its range.
export function withRun(levels: readonly Level[], index: number, run: Run): Level[] {
  return levels.map((level, i) => (i === index ? { ...runOf(run), upTo: level.upTo } : level))
}

// Drops a level; the one above widens down to cover its range, or the one below up to 10.
export function removeLevel(levels: readonly Level[], index: number): Level[] {
  if (levels.length <= 1) return [...levels]
  const rest = levels.filter((_, i) => i !== index)
  return index === levels.length - 1
    ? rest.map((level, i) => (i === rest.length - 1 ? { ...level, upTo: COMPLEXITY_MAX } : level))
    : rest
}

// A bare model alias such as "opus" reads capitalised; a full model id reads as it is.
export function runLabel(run: Run, say: typeof t = t): string {
  const name =
    run.model === null
      ? say(`vendor.${run.agent}`)
      : /^[a-z]+$/.test(run.model)
        ? run.model[0].toUpperCase() + run.model.slice(1)
        : run.model
  return run.effort === null
    ? name
    : say('orchestrator.run.withEffort', { name, effort: run.effort })
}

export type Size = 'small' | 'medium' | 'large'

export function sizeOf(complexity: number): Size {
  if (complexity <= 3) return 'small'
  return complexity <= 6 ? 'medium' : 'large'
}

// The task's own run while its agent has a free account; else the planner's run, else the nearest
// stronger level whose agent has one, else the nearest weaker; with no free account anywhere, the
// task's own run, which waits.
export function runWithFreeAccount(
  task: { builder: Run; complexity: number },
  { levels, planner }: WhoBuilds,
  canBuild: (agent: AgentKind) => boolean
): Run {
  if (canBuild(task.builder.agent)) return task.builder
  const own = levels.findIndex((level) => sameRun(level, task.builder))
  const at = own === -1 ? levelIndexFor(task.complexity, levels) : own
  const stronger = levels.slice(own === -1 ? at : at + 1)
  const weaker = levels.slice(0, at).reverse()
  const found = [planner, ...stronger, ...weaker].find(({ agent }) => canBuild(agent))
  return found ? runOf(found) : task.builder
}
