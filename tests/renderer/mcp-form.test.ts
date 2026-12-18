import { expect, it } from 'vitest'
import { mcpServerInput, type McpFormState } from '../../src/renderer/src/mcp-form'

const draft: McpFormState = {
  id: 'server-id',
  name: 'server',
  transport: 'http',
  url: '',
  command: 'server',
  args: [],
  headerName: ''
}

it('trims the HTTP URL before saving MCP metadata', () => {
  expect(mcpServerInput({ ...draft, url: '  https://example.com/mcp \n' })).toEqual({
    id: 'server-id',
    name: 'server',
    transport: 'http',
    url: 'https://example.com/mcp',
    headerName: undefined
  })
})

it('drops blank stdio arguments while preserving spaces in values', () => {
  expect(
    mcpServerInput({
      ...draft,
      transport: 'stdio',
      args: ['--flag', '', '  ', ' value with spaces ', '']
    })
  ).toEqual({
    id: 'server-id',
    name: 'server',
    transport: 'stdio',
    command: 'server',
    args: ['--flag', ' value with spaces ']
  })
})

it('trims the stdio executable while preserving spaces inside its path', () => {
  expect(
    mcpServerInput({ ...draft, transport: 'stdio', command: ' \t/path/my server\n' })
  ).toMatchObject({ command: '/path/my server' })
})
