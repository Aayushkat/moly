import { expect, it } from 'vitest'
import { addProject, createSpace } from '../../src/main/spaces'
import { defaultState } from '../../src/main/store'
import { LINEAR_MCP_URL } from '../../src/shared/linear'
import { HIGGSFIELD_URL } from '../../src/shared/higgsfield'
import { mcpServerView } from '../../src/renderer/src/mcp-server-view'
import type { McpServerConfig } from '../../src/shared/types'

const browser: McpServerConfig = {
  id: 'browser',
  name: 'browser-tools',
  transport: 'stdio',
  command: 'npx',
  envSecretRefs: { TOKEN: 'ref', API_KEY: 'ref' }
}

it('lists each secret with its Keychain state and counts only the missing ones', () => {
  const view = mcpServerView(
    browser,
    { header: null, env: { TOKEN: true, API_KEY: false } },
    [],
    []
  )
  expect(view.secrets).toEqual([
    { name: 'TOKEN', stored: true },
    { name: 'API_KEY', stored: false }
  ])
  expect(view.missing).toBe(1)
})

it('names the header secret and leaves secrets unknown until Keychain is read', () => {
  const http: McpServerConfig = {
    id: 'h',
    name: 'docs',
    transport: 'http',
    url: 'https://docs.example/mcp',
    headerName: 'X-Key',
    headerSecretRef: 'ref'
  }
  expect(mcpServerView(http, undefined, [], [])).toMatchObject({
    secrets: [{ name: 'X-Key', stored: null }],
    missing: 0
  })
  expect(mcpServerView(http, { header: false, env: {} }, [], []).missing).toBe(1)
})

it('Linear and Higgsfield servers never count as missing secrets', () => {
  const missing = { header: false, env: {} }
  for (const url of [LINEAR_MCP_URL, HIGGSFIELD_URL]) {
    const server: McpServerConfig = {
      id: url,
      name: url,
      transport: 'http',
      url,
      headerSecretRef: 'ref'
    }
    expect(mcpServerView(server, missing, [], [])).toMatchObject({ secrets: [], missing: 0 })
  }
})

it('names the spaces the server is on in and the projects that differ from their space', () => {
  const state = defaultState()
  const [work] = state.spaces
  const pet = createSpace(state, 'Pet')
  work.mcpServerIds = ['browser']
  const off = addProject(state, '/off', work.id)
  const follows = addProject(state, '/follows', work.id)
  const on = addProject(state, '/on', pet.id)
  off.overrides.mcpOverlay = { enabled: [], disabled: ['browser'] }
  on.overrides.mcpOverlay = { enabled: ['browser'], disabled: [] }
  follows.overrides.mcpOverlay = { enabled: ['browser'], disabled: [] }

  const view = mcpServerView(browser, undefined, state.spaces, state.projects)

  expect(view.spaces).toEqual([work])
  expect(view.exceptions).toEqual([
    { project: off, on: false },
    { project: on, on: true }
  ])
})
