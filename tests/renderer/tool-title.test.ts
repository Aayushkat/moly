import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import {
  errorLine,
  groupToolFailures,
  toolTitle,
  toolFields,
  type ToolNames,
  type ToolTitleInput
} from '../../src/renderer/src/tool-title'
import { outputTail } from '../../src/shared/tool-output'
import { MolylabMcp } from '../../src/main/comms/molylab-mcp'
import { registerScriptTools } from '../../src/main/comms/script-tools'
import type { AppState } from '../../src/shared/types'
import { setLanguage } from '../../src/renderer/src/strings/t'

const names: ToolNames = {
  sessions: [{ id: 's1', name: 'Orchestrator', taskId: 't1' }],
  tasks: [{ id: 't1', title: 'molylab' }]
}
const input = {
  id: 's1',
  to: 's1',
  title: 'Build it',
  goal: 'Ship it',
  goals: ['g1', 'g2'],
  ticket: 'ENG-720',
  task: 'T1',
  item: 'W1',
  name: 'accessibility',
  names: ['STRIPE_KEY', 'OTHER_KEY'],
  pull: 12,
  change: { setting: 'fastMode' },
  issue: 'ENG-720',
  other: 'ENG-721',
  url: 'https://example.test/image',
  query: 'tools',
  team: 'ENG',
  description: 'Check two sessions'
}
const cases: [string, string, string][] = [
  ['list_sessions', 'Listed sessions', ''],
  ['read_session', 'Read session', 'Orchestrator · molylab'],
  ['send_message', 'Sent a message to', 'Orchestrator · molylab'],
  ['create_task', 'Created worktree', 'Build it'],
  ['create_session', 'Created session', 'Orchestrator · molylab'],
  ['wait_for_session', 'Waiting for', 'Orchestrator · molylab'],
  ['list_skills', 'Listed skills', ''],
  ['skill_status', 'Read skill status', 'accessibility'],
  ['request_skill', 'Requested skill', 'accessibility'],
  ['request_secret', 'Requested secrets', 'STRIPE_KEY, OTHER_KEY'],
  ['start_work', 'Started work', 'Build it'],
  ['work_built', 'Finished building', 'W1'],
  ['report_check', 'Reported check', 'W1'],
  ['report_fixes', 'Reported fixes', 'W1'],
  ['work_status', 'Read work status', 'W1'],
  ['orchestrator_status', 'Read orchestrator status', ''],
  ['add_goal', 'Added goal', 'Ship it · ENG-720'],
  ['reprioritise', 'Changed goal priority', 'Ship it'],
  ['hold_goals', 'Held goals', 'g1, g2'],
  ['resume_goals', 'Resumed goals', 'g1, g2'],
  ['put_aside_task', 'Put aside task', 'T1'],
  ['cancel_goal', 'Cancelled goal', 'Ship it'],
  ['delete_goal', 'Deleted goal', 'Ship it'],
  ['resume_task', 'Resumed task', 'T1'],
  ['retry_task', 'Retried task', 'T1'],
  ['stop_full_run', 'Stopped full test run', ''],
  ['run_full_run', 'Started full test run', ''],
  ['accept_task', 'Accepted task', 'T1'],
  ['explain_goal', 'Explained goal', 'Ship it'],
  ['explain_task', 'Explained task', 'T1'],
  ['change_plan', 'Changed plan', 'Ship it'],
  ['propose_pull_requests', 'Proposed pull requests', ''],
  ['open_pull_requests', 'Opened pull requests', ''],
  ['merge_pull_request', 'Merged pull request', '12'],
  ['fix_pull_request', 'Started fixing pull request', '12 · T1'],
  ['change_setting', 'Changed setting', 'fastMode'],
  ['update_moly', 'Updated Moly', ''],
  ['submit_plan', 'Submitted plan', ''],
  ['give_to_orchestrator', 'Gave to the orchestrator', 'Build it'],
  ['linear_read_issue', 'Linear', 'read ENG-720 Ticket title'],
  ['linear_image', 'Linear', 'read image https://example.test/image'],
  ['linear_team', 'Linear', 'read team ENG'],
  ['linear_find_issues', 'Linear', 'searched issues tools · ENG'],
  ['linear_create_issue', 'Linear', 'created ENG-720 Ticket title'],
  ['linear_update_issue', 'Linear', 'updated ENG-720 Ticket title'],
  ['linear_comment', 'Linear', 'commented on ENG-720'],
  ['linear_edit_comment', 'Linear', 'edited comment s1'],
  ['linear_delete_comment', 'Linear', 'deleted comment s1'],
  ['linear_relate', 'Linear', 'related issues ENG-720 · ENG-721'],
  ['linear_unrelate', 'Linear', 'removed relation between ENG-720 · ENG-721'],
  ['linear_attach_link', 'Linear', 'attached link to ENG-720'],
  ['moly_search', 'Check two sessions', ''],
  ['moly_read', 'Check two sessions', ''],
  ['moly_run', 'Check two sessions', '']
]
function call(tool: string, overrides: Partial<ToolTitleInput> = {}): ToolTitleInput {
  return {
    toolName: `mcp__molylab__${tool}`,
    title: 'Agent title',
    status: 'completed',
    input,
    result: JSON.stringify({ id: 'ENG-720', title: 'Ticket title', sessionId: 's1' }),
    ...overrides
  }
}

it.each(cases)('names %s for both MCP name formats', (tool, lead, detail) => {
  for (const codex of [false, true]) {
    const toolName = codex ? `mcp.molylab.${tool}` : `mcp__molylab__${tool}`
    expect(
      toolTitle(call(tool, { toolName, input: codex ? { arguments: input } : input }), names)
    ).toEqual({
      ...(tool.startsWith('moly_') ? { commands: undefined } : {}),
      lead,
      detail,
      rawName: toolName,
      failureReason: null,
      separator: tool.startsWith('linear_') ? ' · ' : ' '
    })
  }
})

it('covers the names in all local tool registrations', () => {
  const paths = [
    'comms/molylab-mcp',
    'comms/messenger',
    'linear/tools',
    'orchestrator/tools',
    'secrets/secret-requests',
    'skills/agent-tools',
    'work/work-tools'
  ]
  const registered = paths.flatMap((path) => {
    const source = readFileSync(new URL(`../../src/main/${path}.ts`, import.meta.url), 'utf8')
    return [
      ...source.matchAll(
        /(?:(?:registerTool|registerLinearTool|command)\(|commands\.add\(\{\s*name:)\s*'([^']+)'/g
      )
    ].map((match) => match[1])
  })
  registerScriptTools(
    {
      commands: new MolylabMcp({
        server: { port: 0, route: () => {} },
        store: { get: () => ({}) as AppState },
        sessions: { transcriptSnapshot: () => [] }
      }).commands,
      registerMcpOnlyTool: ({ name }) => registered.push(name)
    },
    ''
  )
  expect(cases.map(([name]) => name).sort()).toEqual(registered.sort())
})

it.each(['mcp__chrome__take_screenshot', 'mcp.chrome.take_screenshot'])(
  'names another server: %s',
  (toolName) => {
    expect(toolTitle(call('', { toolName }), names)).toMatchObject({
      lead: 'Chrome',
      detail: 'take screenshot',
      rawName: toolName
    })
  }
)
it('uses the generic form for remote molylab tools', () => {
  expect(toolTitle(call('jobs_wait'), names)).toMatchObject({
    lead: 'Molylab',
    detail: 'jobs wait'
  })
})
it('keeps the agent title for built-in tools', () => {
  expect(toolTitle(call('', { toolName: 'Bash', title: 'List files' }), names)).toMatchObject({
    lead: 'List files',
    detail: '',
    rawName: 'Bash'
  })
})
it('can read the raw Codex name from the title', () => {
  expect(
    toolTitle(
      call('wait_for_session', { toolName: null, title: 'mcp.molylab.wait_for_session' }),
      names
    ).lead
  ).toBe('Waiting for')
})
it('unwraps MCP text results and string arguments', () => {
  expect(
    toolTitle(
      call('linear_read_issue', {
        input: { arguments: JSON.stringify({ issue: 'ENG-720' }) },
        result: { content: [{ type: 'text', text: '{"id":"ENG-720","title":"From result"}' }] }
      }),
      names
    ).detail
  ).toBe('read ENG-720 From result')
})
it.each(['not JSON', outputTail('x'.repeat(65_000) + '\n{"title":"tail"}'), null])(
  'falls back to input when the result cannot supply a ticket',
  (result) => {
    expect(toolTitle(call('linear_create_issue', { result }), names).detail).toBe(
      'created ENG-720 Build it'
    )
  }
)
it('uses the create result key and input title together', () => {
  expect(
    toolTitle(
      call('linear_create_issue', { input: { title: 'New ticket' }, result: '{"id":"ENG-722"}' }),
      names
    ).detail
  ).toBe('created ENG-722 New ticket')
})
it('keeps a missing session id as its fallback', () => {
  expect(toolTitle(call('read_session', { input: { id: 'gone' } }), names).detail).toBe('gone')
})
it.each(['\n```text\n\n timed out \n```\nnext', '\n~~~\ntimed out\n~~~'])(
  'finds the first real error line',
  (result) => {
    expect(errorLine(result)).toBe('timed out')
    expect(
      toolTitle(call('wait_for_session', { status: 'failed', result }), names).failureReason
    ).toBe('timed out')
  }
)
it.each(['', '\n```\n```\n', ' \n '])('uses failed for empty errors', (result) => {
  expect(errorLine(result)).toBe('failed')
})
it('reads errors from MCP content', () => {
  expect(
    toolTitle(
      call('read_session', {
        status: 'failed',
        result: { content: [{ type: 'text', text: '```\nissue not found\n```' }] }
      }),
      names
    ).failureReason
  ).toBe('issue not found')
})
it.each(['ru', 'uk', 'es', 'fr'] as const)(
  'uses explicit %s copy regardless of ambient language',
  (language) => {
    setLanguage('en')
    const result = toolTitle(call('wait_for_session', { status: 'failed', result: '' }), {
      ...names,
      language
    })
    expect(result.lead).not.toBe('Waiting for')
    expect(result.failureReason).not.toBe('failed')
    expect(result.detail).toBe('Orchestrator · molylab')
  }
)

it('names a script by its description and the commands it called, not its code', () => {
  const result = {
    content: [{ type: 'text', text: '{"a":1}\nMoly commands called: overview, read_session ×2' }]
  }
  expect(
    toolTitle(
      call('moly_read', { input: { description: 'Check two sessions', code: 'x' }, result }),
      names
    )
  ).toMatchObject({
    lead: 'Check two sessions',
    detail: '',
    commands: 'overview, read_session ×2'
  })
})

it('folds consecutive failures by raw name, input and first real error line', () => {
  const first = call('wait_for_session', { status: 'failed', result: '```\ntimed out\n```' })
  const second = { ...first, result: '\n timed out\nDifferent detail' }
  const third = { ...first, input: Object.fromEntries(Object.entries(input).reverse()) }
  expect(groupToolFailures([first, second, third])).toEqual([[first, second, third]])
})

it('keeps different failing calls and turns apart', () => {
  const first = {
    ...call('wait_for_session', { status: 'failed', result: 'timed out' }),
    turnId: 't1'
  }
  for (const changed of [
    { toolName: 'mcp__molylab__read_session' },
    { input: { id: 'another' } },
    { result: 'permission denied' },
    { turnId: 't2' }
  ]) {
    const middle = { ...first, ...changed }
    expect(groupToolFailures([first, middle, first])).toEqual([[first], [middle], [first]])
  }
})

it('decodes detail fields and keeps multiple session field labels distinct', () => {
  expect(
    toolFields(
      { arguments: JSON.stringify({ from: 'a', to: 'b', id: 'a', include_comments: true }) },
      { a: 'First', b: 'Second' }
    )
  ).toEqual([
    ['From', 'First'],
    ['To', 'Second'],
    ['Session', 'First'],
    ['Include comments', true]
  ])
  expect(toolFields('not JSON', {})).toEqual([['Input', 'not JSON']])
  expect(toolFields({ value: 'toString' }, {})).toEqual([['Value', 'toString']])
  expect(toolFields({ arguments: '[1,2]' }, {})).toEqual([['Input', [1, 2]]])
})
