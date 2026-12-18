import { z } from 'zod'
import { t } from '../../renderer/src/strings/t'
import type { LidDeps } from './lid-action'
import { lidBackupFile } from './lid-backup'
import { powercfgCommand, systemPowercfg } from './powercfg'

const testLidSchema = z.object({
  powercfg: z.tuple([z.string().min(1)], z.string()),
  backupFile: z.string().min(1)
})

/**
 * The powercfg and backup Moly and its watchdog use: Windows' own, or the fake e2e names in MOLY_TEST_LID,
 * `{"powercfg": [program, ...args], "backupFile": path}`. The two are swapped together, so a test run never
 * changes the real lid action and never reads, restores or deletes the author's own backup.
 */
export function lidSystem(env: NodeJS.ProcessEnv): LidDeps {
  const raw = env['MOLY_TEST_LID']
  if (!raw) return { run: systemPowercfg, backupFile: lidBackupFile() }
  try {
    const { powercfg, backupFile } = testLidSchema.parse(JSON.parse(raw))
    const [program, ...leading] = powercfg
    return { run: powercfgCommand(program, leading), backupFile }
  } catch {
    throw new Error(t('errors.lidTestOverride'))
  }
}
