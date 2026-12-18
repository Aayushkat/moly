import { t } from '../../renderer/src/strings/t'
import { codeOf, exitStatus } from '../errno'
import { runFileSync } from './spawn'

/** Runs ps synchronously and returns its stdout; throws execFileSync's error when it fails. */
export type RunPs = (args: readonly string[]) => string

const systemPs: RunPs = (args) => runFileSync('/bin/ps', args, { timeout: 3_000 })

/** When a Mac process started, from the time ps says it has run; null when there is no such process. */
export function macStartedAt(pid: number, ps = systemPs, now = Date.now()): number | null {
  let output: string
  try {
    output = ps(['-o', 'etime=', '-p', String(pid)])
  } catch (error) {
    // ps exits 1 with nothing printed when no process has the pid.
    if (exitStatus(error) === 1) return null
    const code = String(exitStatus(error) ?? codeOf(error))
    throw new Error(t('errors.macProcessStartUnreadable', { pid, code }), { cause: error })
  }
  const elapsed = parseElapsed(output)
  if (elapsed === null)
    throw new Error(t('errors.macProcessStartUnreadable', { pid, code: 'output' }))
  return now - elapsed
}

// ps's elapsed time: [[days-]hours:]minutes:seconds.
const ELAPSED = /^\s*(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)\s*$/

/** The milliseconds in ps's elapsed time, or null when the text is not one. */
export function parseElapsed(text: string): number | null {
  const parts = ELAPSED.exec(text)
  if (!parts) return null
  const [, days = '0', hours = '0', minutes = '0', seconds = '0'] = parts
  return (
    (((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000
  )
}
