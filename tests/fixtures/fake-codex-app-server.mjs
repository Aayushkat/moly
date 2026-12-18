import { createInterface } from 'node:readline'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const home = process.env.CODEX_HOME
writeFileSync(
  join(home, 'probe-ran'),
  JSON.stringify({
    pid: process.pid,
    args: process.argv.slice(2),
    env: {
      CODEX_HOME: home,
      hasOpenAiKey: 'OPENAI_API_KEY' in process.env,
      hasCodexKey: 'CODEX_API_KEY' in process.env
    }
  })
)
const calls = []

function respond(id, result) {
  process.stdout.write(
    JSON.stringify(result.error ? { id, error: { message: result.error } } : { id, result }) + '\n'
  )
}

// Calls a server from the session config Moly hands Codex in CODEX_CONFIG, as Codex would.
async function callMcp({ server, method, params }) {
  const entry = JSON.parse(process.env.CODEX_CONFIG ?? '{}').mcp_servers?.[server]
  if (!entry?.url) return { error: 'no MCP server ' + server }
  const response = await fetch(entry.url, {
    method: 'POST',
    headers: {
      ...entry.http_headers,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream'
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  })
  const body = await response.json()
  return body.error ? { error: body.error.message } : body.result
}
const fixture = join(home, 'fake-threads.json')
const threads = existsSync(fixture) ? JSON.parse(readFileSync(fixture, 'utf8')) : null
createInterface({ input: process.stdin }).on('line', (line) => {
  const request = JSON.parse(line)
  if (request.id === undefined) return
  if (process.env.FAKE_HANG_READ === '1' && request.method !== 'initialize') return
  if (request.method === 'fake/mcp') {
    void callMcp(request.params).then(
      (result) => respond(request.id, result),
      (error) => respond(request.id, { error: error.message })
    )
    return
  }
  let result = {}
  if (threads && request.method.startsWith('thread/')) {
    calls.push({ method: request.method, params: request.params })
    writeFileSync(join(home, 'thread-calls.json'), JSON.stringify(calls))
    const id = request.params.threadId
    if (request.method === 'thread/read' && threads.readMode === 'exit') process.exit(1)
    if (request.method === 'thread/read' && threads.readMode === 'hang') return
    if (request.method === 'thread/read') {
      const thread = threads.threads.find((thread) => thread.id === id)
      result = thread ? { thread } : { error: 'thread not loaded: ' + id }
    }
    if (request.method === 'thread/list') {
      const listed = threads.threads.filter(
        (thread) => Boolean(thread.archived) === request.params.archived
      )
      const cursor = Number(request.params.cursor ?? 0)
      const limit = threads.pageSize ?? 100
      result = {
        data: listed.slice(cursor, cursor + limit),
        nextCursor: cursor + limit < listed.length ? String(cursor + limit) : null
      }
    }
    if (request.method === 'thread/delete') {
      if (!threads.threads.some((thread) => thread.id === id))
        result = { error: 'no rollout found for thread id ' + id }
      else if (threads.errors?.[id]) result = { error: threads.errors[id] }
      else if (threads.keep !== id)
        threads.threads = threads.threads.filter((thread) => thread.id !== id)
      writeFileSync(fixture, JSON.stringify(threads))
    }
  }
  if (request.method === 'account/rateLimits/read')
    result = JSON.parse(readFileSync(join(home, 'fake-limits.json'), 'utf8'))
  respond(request.id, result)
})
