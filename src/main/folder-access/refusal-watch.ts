import { createInterface } from 'node:readline'
import { runFile, spawnProcess } from '../process/spawn'
import { createTccRefusalReader, type AccessRefusal } from './tcc-log'

const STDERR_TAIL_CHARS = 2000
const PREDICATE = 'subsystem == "com.apple.TCC" AND eventMessage BEGINSWITH "AUTHREQ_"'

// macOS charges a refusal to the app that started the process: the installed app, or Electron's own
// bundle when Moly runs from source.
export function responsibleBundleId(packaged: boolean): string {
  return packaged ? 'dev.molylab.app' : 'com.github.Electron'
}

/** null once the process has exited: ps then finds no such pid. */
async function processGroupOf(pid: number): Promise<number | null> {
  try {
    const { stdout } = await runFile('/bin/ps', ['-o', 'pgid=', '-p', String(pid)], {
      timeout: 5000
    })
    const group = Number(stdout.trim())
    return Number.isInteger(group) && group > 0 ? group : null
  } catch {
    return null
  }
}

/**
 * Streams macOS's privacy log and reports each folder refusal charged to `bundleId`, with the
 * process group of the process that was refused. Returns the stop.
 */
export function watchFolderRefusals({
  bundleId,
  onRefusal
}: {
  bundleId: string
  onRefusal: (refusal: AccessRefusal, group: number | null) => void
}): () => void {
  const child = spawnProcess(
    '/usr/bin/log',
    ['stream', '--style', 'ndjson', '--predicate', PREDICATE],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let ended = false
  let stderrTail = ''
  child.stderr.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-STDERR_TAIL_CHARS)
  })
  const failed = (reason: string): void => {
    if (ended) return
    ended = true
    console.error(`Watching macOS folder refusals stopped: ${reason}`, stderrTail.trim())
  }
  child.once('error', (error) => failed(error.message))
  // close, not exit, so the stderr tail is read to the end.
  child.once('close', (code, signal) => failed(`log stream exited (${signal ?? code})`))
  const read = createTccRefusalReader(bundleId)
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
    const refusal = read(line)
    if (refusal)
      void processGroupOf(refusal.accessingPid).then((group) => {
        if (!ended) onRefusal(refusal, group)
      })
  })
  // A crash or app.exit skips the stop; log stream then dies of a broken pipe on its next line.
  return () => {
    if (ended) return
    ended = true
    child.kill()
  }
}
