import { expect, it } from 'vitest'
import { molyScriptTool, scriptDescription } from '../../src/shared/moly-scripts'

it('recognises only qualified Moly script tools, including metadata identity', () => {
  for (const prefix of ['mcp__molylab__', 'mcp.molylab.', 'molylab__']) {
    for (const tool of ['moly_read', 'moly_search', 'moly_run']) {
      expect(molyScriptTool({ title: prefix + tool })).toBe(tool)
      expect(
        molyScriptTool({
          title: 'Display title',
          _meta: { claudeCode: { toolName: prefix + tool } }
        })
      ).toBe(tool)
    }
  }
  for (const title of [
    'moly_read',
    'mcp__other__moly_read',
    'mcp.other.moly_search',
    'mcp__molylab__moly_reader'
  ]) {
    expect(molyScriptTool({ title })).toBeNull()
  }
})

it('reads descriptions from direct and wrapped adapter inputs without falling back to code', () => {
  const input = { description: ' Count open tickets ', code: 'return 1' }
  expect(scriptDescription(input)).toBe('Count open tickets')
  expect(scriptDescription({ arguments: input })).toBe('Count open tickets')
  for (const value of [
    null,
    [],
    'invalid',
    { code: 'return 1' },
    { description: ' ' },
    { arguments: null },
    { arguments: { description: 1 } }
  ]) {
    expect(scriptDescription(value)).toBeNull()
  }
})
