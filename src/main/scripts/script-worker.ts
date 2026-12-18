import { parentPort, workerData } from 'node:worker_threads'
import { tEnglish } from '../../renderer/src/strings/english'
import { messageOf } from '../../shared/errors'
import { runScript, type ScriptOutcome } from './script-engine'
import type { HostMessage, WorkerMessage } from './script-sandbox'

// Entry of the worker thread `runSandboxedScript` starts: runs one snippet, asks the host for each
// command, and reports the outcome. The host terminates the thread afterwards.

const port = parentPort
if (port === null || typeof workerData !== 'string')
  throw new Error('script-worker runs as a worker')

const replies = new Map<number, (reply: HostMessage) => void>()
let nextId = 0
port.on('message', (reply: HostMessage) => {
  replies.get(reply.id)?.(reply)
  replies.delete(reply.id)
})

const send = (message: WorkerMessage): void => port.postMessage(message)

void runScript(workerData, (command, args) => {
  const id = nextId++
  return new Promise((resolve, reject) => {
    replies.set(id, (reply) =>
      reply.ok ? resolve(JSON.parse(reply.json)) : reject(new Error(reply.message))
    )
    send({ type: 'call', id, command, args })
  })
})
  .catch((error: unknown): ScriptOutcome => ({
    ok: false,
    message: tEnglish('comms.script.sandboxFailed', { error: messageOf(error) })
  }))
  .then((outcome) => send({ type: 'done', outcome }))
