import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { tEnglish } from '../../renderer/src/strings/english'
import { OUTSIDE_APPS_ADDRESS_FILE_ENV, OUTSIDE_APPS_TOKEN_ENV } from '../../shared/outside-apps'
import { BRIDGE_TIMEOUT_MS, relayLine } from './bridge'

async function main(): Promise<void> {
  const addressFile = process.env[OUTSIDE_APPS_ADDRESS_FILE_ENV]
  const token = process.env[OUTSIDE_APPS_TOKEN_ENV]
  delete process.env[OUTSIDE_APPS_TOKEN_ENV]
  if (!addressFile || !token) {
    process.stderr.write(`${tEnglish('outsideApps.bridgeConfiguration')}\n`)
    process.exitCode = 2
    return
  }
  const closed = new AbortController()
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  const pending = new Set<Promise<void>>()
  input.once('close', () => closed.abort())
  for await (const line of input) {
    if (!line.trim()) continue
    const signal = AbortSignal.any([closed.signal, AbortSignal.timeout(BRIDGE_TIMEOUT_MS)])
    const task = relayLine(
      line,
      { readAddress: () => readFile(addressFile, 'utf8'), token, fetch },
      signal
    ).then((reply) => {
      if (reply !== undefined && !closed.signal.aborted) process.stdout.write(`${reply}\n`)
    })
    pending.add(task)
    void task.finally(() => pending.delete(task))
  }
  await Promise.all(pending)
}

process.stdout.on('error', () => process.exit(1))
void main().catch(() => {
  process.stderr.write(`${tEnglish('outsideApps.bridgeOpenMoly')}\n`)
  process.exitCode = 1
})
