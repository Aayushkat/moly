import { describe, expect, it } from 'vitest'
import { parseImportable, type ImportableEntry } from '../../src/main/mcp-import/parse'
import type { McpImportSource } from '../../src/shared/types'
import { en } from '../../src/renderer/src/strings/en'

const SECRET = 'hunter2-not-a-real-secret'

const claude = (servers: Record<string, unknown>): string => JSON.stringify({ mcpServers: servers })

const only = (source: McpImportSource, text: string): ImportableEntry => {
  const [entry, ...rest] = parseImportable(source, text, [])
  expect(rest).toEqual([])
  if (entry === undefined) throw new Error('no entry parsed')
  return entry
}

const reasonOf = (source: McpImportSource, text: string): string | null => only(source, text).reason

describe('importable Claude servers', () => {
  it('reads a stdio server with literal and empty variables', () => {
    expect(
      only(
        'mcp-json',
        claude({
          files: {
            command: 'npx',
            args: ['-y', '@scope/files', '/tmp/project'],
            env: { LOG_LEVEL: 'debug', API_TOKEN: '' }
          }
        })
      )
    ).toEqual({
      name: 'files',
      project: null,
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@scope/files', '/tmp/project'],
      envNames: ['LOG_LEVEL', 'API_TOKEN'],
      envValues: { LOG_LEVEL: 'debug' },
      reason: null
    })
  })

  it('reads a server without a type as stdio', () => {
    expect(only('mcp-json', claude({ plain: { command: 'node' } }))).toMatchObject({
      transport: 'stdio',
      command: 'node',
      args: []
    })
  })

  it('reads an HTTP server with one header and its literal value', () => {
    expect(
      only(
        'mcp-json',
        claude({
          docs: {
            type: 'http',
            url: 'https://docs.example.com/mcp',
            headers: { 'X-Api-Key': SECRET }
          }
        })
      )
    ).toEqual({
      name: 'docs',
      project: null,
      transport: 'http',
      url: 'https://docs.example.com/mcp',
      headerName: 'X-Api-Key',
      headerValue: SECRET,
      headerVariable: null,
      reason: null
    })
  })

  it('reads an HTTP server with no header, and a header written without a value', () => {
    const open = only(
      'mcp-json',
      claude({ open: { type: 'http', url: 'http://localhost:8080/mcp' } })
    )
    expect(open).toMatchObject({ headerName: null, headerValue: null, reason: null })
    const empty = only(
      'mcp-json',
      claude({
        keyed: { type: 'http', url: 'https://a.example.com', headers: { Authorization: '' } }
      })
    )
    expect(empty).toMatchObject({ headerName: 'Authorization', headerValue: null, reason: null })
  })

  it('reads top-level servers and the ones kept for a listed project folder only', () => {
    const text = JSON.stringify({
      mcpServers: { global: { command: 'one' } },
      projects: {
        '/work/app': { mcpServers: { local: { command: 'two' } } },
        '/work/other': { mcpServers: { skipped: { command: 'three' } } }
      }
    })
    expect(
      parseImportable('claude-user', text, ['/work/app/']).map(({ name, project }) => [
        name,
        project
      ])
    ).toEqual([
      ['global', null],
      ['local', '/work/app/']
    ])
  })

  it('ignores project folders in a .mcp.json', () => {
    const text = JSON.stringify({
      mcpServers: { a: { command: 'x' } },
      projects: { '/work/app': { mcpServers: { b: { command: 'y' } } } }
    })
    expect(parseImportable('mcp-json', text, ['/work/app']).map(({ name }) => name)).toEqual(['a'])
  })

  it('skips a listed project with no usable servers and keeps reading the file', () => {
    const text = JSON.stringify({
      mcpServers: { global: { command: 'one' } },
      projects: { '/work/app': 3, '/work/api': { mcpServers: [] } }
    })
    expect(
      parseImportable('claude-user', text, ['/work/app', '/work/api']).map(({ name }) => name)
    ).toEqual(['global'])
    expect(
      parseImportable('claude-user', '{"mcpServers":{},"projects":[]}', ['/work/app'])
    ).toEqual([])
  })

  it('reads one project once when it is listed or keyed twice', () => {
    const text = JSON.stringify({
      projects: { '/work/app': { mcpServers: { a: { command: 'x' } } } }
    })
    expect(parseImportable('claude-user', text, ['/work/app', '/work/app/'])).toHaveLength(1)
    const twice = JSON.stringify({
      projects: {
        '/work/app': { mcpServers: { a: { command: 'x' } } },
        '/work/app/': { mcpServers: { a: { command: 'x' } } }
      }
    })
    expect(parseImportable('claude-user', twice, ['/work/app'])).toHaveLength(1)
    const emptyLater = JSON.stringify({
      projects: {
        '/work/app': { mcpServers: { a: { command: 'x' } } },
        '/work/app/': { enabledTools: [] }
      }
    })
    expect(parseImportable('claude-user', emptyLater, ['/work/app'])).toHaveLength(1)
  })

  it('returns nothing for a file without servers', () => {
    expect(parseImportable('claude-user', '{}', [])).toEqual([])
    expect(parseImportable('codex', '[model]\nname = "x"', [])).toEqual([])
  })
})

describe('importable Codex servers', () => {
  it('reads a stdio server with literal variables and variables taken from the environment', () => {
    expect(
      only(
        'codex',
        `
[mcp_servers.files]
command = "npx"
args = ["-y", "@scope/files"]
env = { MODE = "fast" }
env_vars = ["API_TOKEN", "MODE"]
`
      )
    ).toEqual({
      name: 'files',
      project: null,
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@scope/files'],
      envNames: ['MODE', 'API_TOKEN'],
      envValues: { MODE: 'fast' },
      reason: null
    })
  })

  it('maps bearer_token_env_var to an Authorization header that needs a value', () => {
    expect(
      only(
        'codex',
        `
[mcp_servers.docs]
url = "https://docs.example.com/mcp"
bearer_token_env_var = "DOCS_TOKEN"
`
      )
    ).toEqual({
      name: 'docs',
      project: null,
      transport: 'http',
      url: 'https://docs.example.com/mcp',
      headerName: 'Authorization',
      headerValue: null,
      headerVariable: 'DOCS_TOKEN',
      reason: null
    })
  })

  it('reads a literal header and a header taken from the environment', () => {
    expect(
      only(
        'codex',
        `
[mcp_servers.literal]
url = "https://a.example.com"
http_headers = { X-Team = "core" }
`
      )
    ).toMatchObject({ headerName: 'X-Team', headerValue: 'core', reason: null })
    expect(
      only(
        'codex',
        `
[mcp_servers.named]
url = "https://a.example.com"
env_http_headers = { X-Api-Key = "NAMED_KEY" }
`
      )
    ).toMatchObject({
      headerName: 'X-Api-Key',
      headerValue: null,
      headerVariable: 'NAMED_KEY',
      reason: null
    })
  })

  it('ignores fields that do not change how the server connects', () => {
    expect(
      reasonOf(
        'codex',
        `
[mcp_servers.tuned]
command = "node"
startup_timeout_sec = 30
enabled = false
`
      )
    ).toBeNull()
  })
})

describe('refusals', () => {
  const refusal = (key: keyof typeof en.errors.mcp): string => en.errors.mcp[key]

  const cases: [title: string, source: McpImportSource, text: string, reason: string][] = [
    [
      'an SSE server',
      'mcp-json',
      claude({ s: { type: 'sse', url: 'https://a.example.com/sse' } }),
      refusal('importSse')
    ],
    [
      'an unknown type',
      'mcp-json',
      claude({ s: { type: 'websocket', url: 'wss://a.example.com' } }),
      refusal('importTypeUnknown')
    ],
    [
      'a Claude entry with neither type nor command',
      'mcp-json',
      claude({ s: { url: 'https://a.example.com' } }),
      refusal('importTypeUnknown')
    ],
    [
      'an entry that is not a table',
      'mcp-json',
      claude({ s: 'npx' }),
      refusal('importTypeUnknown')
    ],
    [
      'a Codex entry with both command and url',
      'codex',
      '[mcp_servers.s]\ncommand = "a"\nurl = "https://a.example.com"',
      refusal('importTypeUnknown')
    ],
    [
      'a Codex entry with neither command nor url',
      'codex',
      '[mcp_servers.s]\nenabled = true',
      refusal('importTypeUnknown')
    ],
    [
      'a substitution in the command',
      'mcp-json',
      claude({ s: { command: '${HOME}/bin/server' } }),
      refusal('importSubstitution')
    ],
    [
      'a substitution in a variable value',
      'mcp-json',
      claude({ s: { command: 'node', env: { TOKEN: '${TOKEN:-none}' } } }),
      refusal('importSubstitution')
    ],
    [
      'a substitution in a header',
      'mcp-json',
      claude({
        s: {
          type: 'http',
          url: 'https://a.example.com',
          headers: { Authorization: 'Bearer ${TOKEN}' }
        }
      }),
      refusal('importSubstitution')
    ],
    [
      'a substitution in a Codex url',
      'codex',
      '[mcp_servers.s]\nurl = "https://${HOST}/mcp"',
      refusal('importSubstitution')
    ],
    [
      'a password in the url',
      'mcp-json',
      claude({ s: { type: 'http', url: `https://user:${SECRET}@a.example.com/mcp` } }),
      refusal('importCredential')
    ],
    [
      'a token in the url query',
      'mcp-json',
      claude({ s: { type: 'http', url: `https://a.example.com/mcp?api_key=${SECRET}` } }),
      refusal('importCredential')
    ],
    [
      'a secret flag in the arguments',
      'mcp-json',
      claude({ s: { command: 'npx', args: ['server', '--api-key', SECRET] } }),
      refusal('importCredential')
    ],
    [
      'a secret assignment in the arguments',
      'codex',
      `[mcp_servers.s]\ncommand = "npx"\nargs = ["server", "--password=${SECRET}"]`,
      refusal('importCredential')
    ],
    [
      'more than one Claude header',
      'mcp-json',
      claude({ s: { type: 'http', url: 'https://a.example.com', headers: { A: '1', B: '2' } } }),
      refusal('importHeaders')
    ],
    [
      'a bearer variable next to a header',
      'codex',
      '[mcp_servers.s]\nurl = "https://a.example.com"\nbearer_token_env_var = "T"\nhttp_headers = { X-A = "1" }',
      refusal('importHeaders')
    ],
    [
      'two headers taken from the environment',
      'codex',
      '[mcp_servers.s]\nurl = "https://a.example.com"\nenv_http_headers = { X-A = "A", X-B = "B" }',
      refusal('importHeaders')
    ],
    [
      'a Claude header helper',
      'mcp-json',
      claude({ s: { type: 'http', url: 'https://a.example.com', headersHelper: '/bin/headers' } }),
      refusal('importHeaderHelper')
    ],
    [
      'a Codex header helper',
      'codex',
      '[mcp_servers.s]\nurl = "https://a.example.com"\nhttp_headers_helper = "/bin/headers"',
      refusal('importHeaderHelper')
    ],
    [
      'a working directory',
      'codex',
      '[mcp_servers.s]\ncommand = "node"\ncwd = "/work/app"',
      refusal('importWorkingDirectory')
    ],
    [
      'a header name Moly cannot send',
      'mcp-json',
      claude({ s: { type: 'http', url: 'https://a.example.com', headers: { 'X Key': '1' } } }),
      refusal('headerNameInvalid')
    ],
    [
      'plain http to another host',
      'mcp-json',
      claude({ s: { type: 'http', url: 'http://a.example.com/mcp' } }),
      refusal('urlInvalid')
    ],
    [
      'a url that is not a url',
      'codex',
      '[mcp_servers.s]\nurl = "not a url"',
      refusal('urlInvalid')
    ],
    [
      'an HTTP entry without a url',
      'mcp-json',
      claude({ s: { type: 'http' } }),
      refusal('urlInvalid')
    ],
    [
      'a built-in host',
      'mcp-json',
      claude({ s: { type: 'http', url: 'https://mcp.linear.app/mcp' } }),
      refusal('builtInHost')
    ],
    ['an empty command', 'mcp-json', claude({ s: { command: '' } }), refusal('commandRequired')],
    [
      'a variable name Moly cannot pass',
      'codex',
      '[mcp_servers.s]\ncommand = "node"\nenv_vars = ["1BAD"]',
      refusal('envNameInvalid')
    ],
    [
      'a substitution in an object key',
      'mcp-json',
      claude({ s: { command: 'node', env: { '${KEY}': 'x' } } }),
      refusal('importSubstitution')
    ],
    [
      'a substitution in an argument',
      'mcp-json',
      claude({ s: { command: 'node', args: ['--dir', '${HOME}'] } }),
      refusal('importSubstitution')
    ],
    [
      'a token before the host in the url',
      'mcp-json',
      claude({ s: { type: 'http', url: `https://${SECRET}@a.example.com/mcp` } }),
      refusal('importCredential')
    ],
    [
      'a working directory on a Claude entry',
      'mcp-json',
      claude({ s: { command: 'node', cwd: '/work/app' } }),
      refusal('importWorkingDirectory')
    ],
    [
      'variables on an HTTP server',
      'mcp-json',
      claude({ s: { type: 'http', url: 'https://a.example.com', env: { A: '1' } } }),
      refusal('importFieldsUnused')
    ],
    [
      'a header on a stdio server',
      'codex',
      '[mcp_servers.s]\ncommand = "node"\nbearer_token_env_var = "T"',
      refusal('importFieldsUnused')
    ],
    [
      'a url on a stdio Claude entry',
      'mcp-json',
      claude({ s: { command: 'node', url: 'https://a.example.com' } }),
      refusal('importFieldsUnused')
    ],
    [
      'a name with a dot',
      'mcp-json',
      claude({ 'my.server': { command: 'node' } }),
      refusal('nameInvalid')
    ],
    [
      'a name that is too long',
      'mcp-json',
      claude({ [`n${'x'.repeat(40)}`]: { command: 'node' } }),
      refusal('nameInvalid')
    ],
    [
      'a reserved name',
      'mcp-json',
      claude({ molylab: { command: 'node' } }),
      refusal('nameReserved')
    ],
    [
      'the reserved name preview',
      'codex',
      '[mcp_servers.preview]\ncommand = "node"',
      refusal('nameReserved')
    ],
    [
      'args that are not strings',
      'mcp-json',
      claude({ s: { command: 'node', args: [1] } }),
      refusal('importFieldInvalid')
    ],
    [
      'a variable value that is not a string',
      'mcp-json',
      claude({ s: { command: 'node', env: { A: 1 } } }),
      refusal('importFieldInvalid')
    ],
    [
      'a command that is not a string',
      'codex',
      '[mcp_servers.s]\ncommand = 3',
      refusal('importFieldInvalid')
    ]
  ]

  it.each(cases)('refuses %s', (_title, source, text, reason) => {
    const entry = only(source, text)
    expect(entry.reason).toBe(reason)
    expect(entry).not.toHaveProperty('url')
    expect(entry).not.toHaveProperty('args')
    expect(entry).not.toHaveProperty('envValues')
    expect(entry).not.toHaveProperty('headerValue')
  })

  it('never puts a value from the file in a reason', () => {
    const reasons = cases.map(([, source, text]) => reasonOf(source, text))
    for (const reason of reasons) expect(reason).not.toContain(SECRET)
  })

  it('keeps refusing one entry from hiding the others', () => {
    const entries = parseImportable(
      'mcp-json',
      claude({ bad: { type: 'sse', url: 'https://a.example.com' }, good: { command: 'node' } }),
      []
    )
    expect(entries.map(({ name, reason }) => [name, reason === null])).toEqual([
      ['bad', false],
      ['good', true]
    ])
  })

  it('accepts a harmless argument that looks like a plain word', () => {
    expect(
      reasonOf(
        'mcp-json',
        claude({ s: { command: 'npx', args: ['-y', 'server', '--port', '3000'] } })
      )
    ).toBeNull()
  })
})

describe('unreadable files', () => {
  it.each<[McpImportSource, string]>([
    ['mcp-json', '{ not json'],
    ['claude-user', '[]'],
    ['mcp-json', '{"mcpServers": []}'],
    ['codex', 'mcp_servers = [']
  ])('throws for %s text %s without quoting it', (source, text) => {
    expect(() => parseImportable(source, text, ['/work/app'])).toThrow(
      en.errors.mcp.importUnreadable
    )
  })

  it('does not repeat the file in the error', () => {
    try {
      parseImportable('codex', `[mcp_servers.s]\ncommand = "${SECRET}`, [])
      expect.unreachable()
    } catch (error) {
      expect(String(error)).not.toContain(SECRET)
    }
  })
})
