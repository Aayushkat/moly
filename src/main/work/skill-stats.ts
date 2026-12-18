import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { t } from '../../renderer/src/strings/t'
import type { SkillFlowTotals } from '../../shared/types'
import { writeAtomically } from '../atomic-write'
import { codeOf, unlessCode } from '../errno'
import { dayOf } from '../../shared/day'
import { pruneStats, skillTotals, type Stats } from './stats'

export const STATS_FILE = 'stats.json'

const count = z.number().int().min(0)
const fileSchema = z.object({
  days: z.record(
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    z.record(
      z.string(),
      z.object({
        items: count,
        remarks: count,
        outside: count,
        fixed: count,
        declined: count,
        selfChecks: count
      })
    )
  )
})

export function logTotalsFailure(error: unknown): void {
  console.error('Updating the skill totals failed', error)
}

// checks/stats.json: what the skills have reported over the last 90 days, kept when sessions are deleted.
export class SkillStats {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly dir: string,
    private readonly now: () => Date = () => new Date()
  ) {}

  today(): string {
    return dayOf(this.now())
  }

  totals(): Promise<SkillFlowTotals[]> {
    return this.queued(async () => skillTotals(await this.load(), this.today()))
  }

  update(change: (stats: Stats) => Stats): Promise<void> {
    return this.queued(async () => {
      const today = this.today()
      const next = pruneStats(change(await this.load()), today)
      try {
        await mkdir(this.dir, { recursive: true, mode: 0o700 })
        await writeAtomically(join(this.dir, STATS_FILE), JSON.stringify(next))
      } catch (error) {
        throw new Error(t('skillFlows.usage.saveFailed'), { cause: error })
      }
    })
  }

  private async load(): Promise<Stats> {
    let text: string | null
    try {
      text = await unlessCode('ENOENT', null, readFile(join(this.dir, STATS_FILE), 'utf8'))
    } catch (error) {
      throw new Error(t('skillFlows.usage.loadFailed', { code: codeOf(error) }), { cause: error })
    }
    if (text === null) return { days: {} }
    try {
      return fileSchema.parse(JSON.parse(text))
    } catch (error) {
      throw new Error(t('skillFlows.usage.loadFailed', { code: 'invalid' }), { cause: error })
    }
  }

  private queued<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => undefined)
    return next
  }
}
