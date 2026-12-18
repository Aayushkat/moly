import { lstat, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  AGENT_KINDS,
  SKILL_ACTIVITY_ACTIONS,
  type SkillActivity,
  type SkillActivityActor,
  type SkillActivityPlace,
  type SkillActivityAction
} from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { unlessCode } from '../errno'
import { writeAtomically } from '../atomic-write'
import { SKILL_NAME_PATTERN } from './placement-state'
import { splitLines } from '../../shared/lines'

const LIMIT = 5_000
const id = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-zA-Z0-9._-]+$/)
const actorSchema = z.union([
  z.literal('user'),
  z.literal('auto-update'),
  z.object({
    kind: z.literal('session'),
    sessionId: id,
    spaceId: id.nullable(),
    projectId: id.nullable(),
    taskId: id.nullable(),
    agent: z.enum(AGENT_KINDS)
  })
])
const placeSchema = z.object({ label: z.string().min(1).max(255), agent: z.enum(AGENT_KINDS) })
const entrySchema = z.object({
  time: z.iso.datetime(),
  skill: z.string().regex(SKILL_NAME_PATTERN),
  action: z.enum(SKILL_ACTIVITY_ACTIONS),
  actor: actorSchema,
  place: placeSchema.optional()
})
let pending: Promise<unknown> = Promise.resolve()

async function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const result = pending.then(work)
  pending = result.catch(() => undefined)
  return result
}

async function readLines(library: string): Promise<string[]> {
  const file = join(library, '.activity.jsonl')
  const info = await unlessCode('ENOENT', null, lstat(file))
  if (!info) return []
  if (!info.isFile()) throw new Error(t('skills.activityInvalid'))
  const text = await readFile(file, 'utf8')
  const lines = splitLines(text)
  if (lines.at(-1) === '') lines.pop()
  return lines
}

function readEntries(lines: string[]): SkillActivity[] {
  return lines.flatMap((line) => {
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      return []
    }
    const entry = entrySchema.safeParse(value)
    return entry.success ? [entry.data] : []
  })
}

export async function readSkillActivity(library: string, skill?: string): Promise<SkillActivity[]> {
  try {
    await pending
    return readEntries(await readLines(library))
      .reverse()
      .filter((entry) => !skill || entry.skill === skill)
  } catch (cause) {
    throw new Error(t('skills.activityReadFailed'), { cause })
  }
}

export async function appendSkillActivity(
  library: string,
  skill: string,
  action: SkillActivityAction,
  actor: SkillActivityActor = 'user',
  place?: SkillActivityPlace
): Promise<void> {
  await enqueue(async () => {
    try {
      const entry = entrySchema.parse({
        time: new Date().toISOString(),
        skill,
        action,
        actor,
        place
      })
      const entries = await readLines(library)
      entries.push(JSON.stringify(entry))
      const valid = entries.map((line) => readEntries([line]).length > 0)
      let expired = Math.max(0, valid.filter(Boolean).length - LIMIT)
      const lines = entries.filter((_, i) => !valid[i] || expired-- <= 0)
      await mkdir(library, { recursive: true })
      await writeAtomically(join(library, '.activity.jsonl'), lines.join('\n') + '\n')
    } catch (cause) {
      throw new Error(t('skills.activityWriteFailed'), { cause })
    }
  })
}
