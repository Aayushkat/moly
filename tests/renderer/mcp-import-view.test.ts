import { expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import {
  firstNewKeys,
  importCounts,
  importedServers,
  importGroups,
  importScope,
  needsAuthorization,
  sharesName,
  togglePick
} from '../../src/renderer/src/mcp-import-view'
import { en } from '../../src/renderer/src/strings/en'
import type { McpImportRow, McpImportSource } from '../../src/shared/types'

const row = (
  key: string,
  source: McpImportSource,
  status: 'new' | 'added',
  { name = key, missing = [] as string[], project = null as string | null } = {}
): McpImportRow => ({
  key,
  name,
  file: {
    'claude-user': '~/.claude.json',
    'mcp-json': '/work/app/.mcp.json',
    codex: '~/.codex/config.toml'
  }[source],
  source,
  project,
  detail: `https://${name}.example.test/mcp`,
  values: { copied: [], missing, variables: [] },
  transport: 'http',
  ...(status === 'new' ? { status, reason: null } : { status, reason: 'It is already added.' })
})

const refused: McpImportRow = {
  key: 'stream',
  name: 'stream',
  file: '~/.claude.json',
  source: 'claude-user',
  project: '/work/web-dashboard',
  detail: null,
  values: null,
  transport: null,
  status: 'refused',
  reason: 'It uses SSE.'
}

const rows = [
  row('docs', 'claude-user', 'new'),
  refused,
  row('local', 'mcp-json', 'new'),
  row('remote', 'codex', 'new', { missing: ['Authorization'] }),
  row('search', 'codex', 'added'),
  row('docs-codex', 'codex', 'new', { name: 'docs' })
]

it('groups rows by file in scan order and labels where Claude Code keeps each one', () => {
  expect(importGroups(rows).map(({ file, rows }) => [file, rows.map(({ key }) => key)])).toEqual([
    ['~/.claude.json', ['docs', 'stream']],
    ['/work/app/.mcp.json', ['local']],
    ['~/.codex/config.toml', ['remote', 'search', 'docs-codex']]
  ])
  expect(importCounts(rows)).toEqual({ new: 4, added: 1, refused: 1 })
  expect(rows.map(importScope)).toEqual([
    en.mcp.import.user,
    'project web-dashboard',
    en.mcp.import.project,
    null,
    null,
    null
  ])
})

it('ticks one new row per name, and ticking another of that name swaps them', () => {
  expect(firstNewKeys(rows)).toEqual(['docs', 'local', 'remote'])
  expect(sharesName(rows, rows[0])).toBe(true)
  expect(sharesName(rows, rows[2])).toBe(false)
  const picked = togglePick(rows, new Set(firstNewKeys(rows)), 'docs-codex')
  expect([...picked].sort()).toEqual(['docs-codex', 'local', 'remote'])
  expect([...togglePick(rows, picked, 'local')].sort()).toEqual(['docs-codex', 'remote'])
})

it('asks for the whole Authorization value and lists imported servers with the ones still missing a value', () => {
  expect(needsAuthorization([rows[0]])).toBe(false)
  expect(needsAuthorization(rows)).toBe(true)
  const state = defaultState()
  state.mcpServers = [
    { id: 'id-docs', name: 'docs', transport: 'http', url: 'https://docs.example.test/mcp' },
    { id: 'id-remote', name: 'remote', transport: 'http', url: 'https://remote.example.test/mcp' }
  ]
  const keys = ['docs', 'local', 'remote']
  expect(
    importedServers(rows, keys, {
      state,
      skipped: [{ key: 'local', reason: 'It changed.' }]
    })
  ).toEqual([
    { id: 'id-docs', name: 'docs', missing: false },
    { id: 'id-remote', name: 'remote', missing: true }
  ])
})
