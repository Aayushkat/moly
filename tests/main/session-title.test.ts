import { expect, it } from 'vitest'
import { defaultState, normalizeState } from '../../src/main/store'
import { defaultSessionName, forkName, manualName } from '../../src/main/session-names'
import {
  cleanTitle,
  fallbackTitle,
  namesSession,
  modelArgs,
  modelEnv,
  titleModel,
  titlePrompt
} from '../../src/main/agents/session-title'
import { SESSION_NAME_MAX_CHARS } from '../../src/shared/sessions'
import { sessionOf } from '../fixtures/session'

it('numbers the default name when it is taken in the same task only', () => {
  const state = defaultState()
  expect(defaultSessionName(state, 'task')).toBe('New session')
  state.sessions = [
    sessionOf('a', { taskId: 'task' }),
    sessionOf('b', { taskId: 'task', name: 'New session 1' }),
    sessionOf('c', { taskId: 'other', name: 'New session 2' })
  ]
  expect(defaultSessionName(state, 'task')).toBe('New session 2')
  expect(defaultSessionName(state, 'other')).toBe('New session')
  expect(defaultSessionName(state, 'task', 'a')).toBe('New session')
})

it('an empty manual name restores the default as if never renamed; others are trimmed and checked', () => {
  const state = defaultState()
  state.sessions = [
    sessionOf('a', { taskId: 'task', name: 'Fix login' }),
    sessionOf('b', { taskId: 'task' })
  ]
  const [a] = state.sessions
  expect(manualName(state, a, '   ')).toEqual({ name: 'New session 1', nameSetByHand: false })
  expect(manualName(state, a, '  Fix   the login ')).toEqual({
    name: 'Fix the login',
    nameSetByHand: true
  })
  expect(() => manualName(state, a, 'x'.repeat(81))).toThrow('at most 80')
  expect(() => manualName(state, a, 'a\u202eb')).toThrow('text-direction')
})

it('asks the cheapest model of the session’s own agent', () => {
  const models = (values: string[]): Parameters<typeof titleModel>[1] => [
    {
      id: 'model',
      name: 'Model',
      type: 'select',
      category: 'model',
      currentValue: values[0],
      options: values.map((value) => ({ value, name: value }))
    }
  ]
  expect(titleModel('claude', [])).toBe('haiku')
  expect(titleModel('codex', models(['gpt-6-sol', 'gpt-6-luna']))).toBe('gpt-6-luna')
  expect(titleModel('grok', models(['grok-5', 'grok-5-fast']))).toBe('grok-5-fast')
  expect(titleModel('codex', models(['gpt-6-sol']))).toBeNull()
  expect(modelArgs('claude', 'haiku', 'P', 'mac')).toEqual(
    expect.arrayContaining([
      '--print',
      '--model',
      'haiku',
      '--no-session-persistence',
      '--strict-mcp-config'
    ])
  )
  expect(modelArgs('codex', 'gpt-6-luna', 'P', 'mac').slice(0, 3)).toEqual([
    'exec',
    '--model',
    'gpt-6-luna'
  ])
  expect(modelArgs('codex', null, 'P', 'mac')).toEqual(
    expect.arrayContaining(['--ephemeral', '--ignore-user-config'])
  )
  expect(modelArgs('grok', null, 'P', 'mac').slice(-2)).toEqual(['--single', 'P'])
  for (const agent of ['claude', 'codex', 'grok'] as const)
    expect(modelArgs(agent, null, 'P', 'mac').at(-1)).toBe('P')
})

it('runs under the session’s sign-in without its MCP secrets', () => {
  expect(
    modelEnv(
      {
        CLAUDE_CONFIG_DIR: '/acct',
        HOME: '/h',
        PATH: '/bin',
        MOLY_SECRET_0: 'token',
        GH_TOKEN: 'gh',
        GIT_CONFIG_COUNT: '1',
        MOLY_SESSION_ID: 's'
      },
      'mac'
    )
  ).toEqual({ CLAUDE_CONFIG_DIR: '/acct', HOME: '/h', PATH: '/bin' })
})

it('keeps the moved Windows home and drops the session’s git identity and tokens', () => {
  const home = {
    HOME: 'C:\\h',
    USERPROFILE: 'C:\\h',
    HOMEDRIVE: 'C:',
    HOMEPATH: '\\h',
    APPDATA: 'C:\\h\\AppData\\Roaming',
    LOCALAPPDATA: 'C:\\h\\AppData\\Local',
    TEMP: 'C:\\h\\AppData\\Local\\Temp',
    TMP: 'C:\\h\\AppData\\Local\\Temp'
  }
  expect(
    modelEnv(
      { ...home, PATH: 'C:\\bin', GH_TOKEN: 'gh', GIT_AUTHOR_NAME: 'n', USER: 'u', SHELL: 's' },
      'windows'
    )
  ).toStrictEqual({ ...home, PATH: 'C:\\bin' })
})

it('only the operator’s first message or the one Moly starts a session with names it', () => {
  expect(
    (['user', 'spawn', 'message', 'continue', 'transfer', 'handoff', 'compact'] as const).filter(
      namesSession
    )
  ).toEqual(['user', 'spawn'])
})

it('keeps a short model title and falls back to the message’s first words at a word boundary', () => {
  expect(cleanTitle('"Fix the login redirect."\n')).toBe('Fix the login redirect')
  expect(cleanTitle('Title: Починить вход')).toBe('Починить вход')
  expect(cleanTitle('')).toBeNull()
  expect(cleanTitle('word '.repeat(20))).toBeNull()
  expect(fallbackTitle('  Please fix the login redirect after signing out  ')).toBe(
    'Please fix the login redirect'
  )
  expect(fallbackTitle('a'.repeat(30) + ' ' + 'b'.repeat(40))).toBe('a'.repeat(30))
  expect(fallbackTitle('   ')).toBeNull()
})

it('names stored sessions on load and keeps names across restarts', () => {
  const state = defaultState()
  state.sessions = [
    sessionOf('a', { taskId: 'task', hasRunTurn: true }),
    sessionOf('b', { taskId: 'task' }),
    sessionOf('c', { taskId: 'task', name: 'Fix login', nameSetByHand: true, autoTitled: true })
  ]
  const raw = JSON.parse(JSON.stringify(state)) as { sessions: Record<string, unknown>[] }
  for (const session of raw.sessions.slice(0, 2)) {
    delete session['name']
    delete session['nameSetByHand']
    delete session['autoTitled']
  }
  const loaded = normalizeState(raw)
  expect(
    loaded.sessions.map(({ name, nameSetByHand, autoTitled }) => [name, nameSetByHand, autoTitled])
  ).toEqual([
    ['New session', false, true],
    ['New session 1', false, false],
    ['Fix login', true, true]
  ])
})

it('sends Claude the conversation prompt once as a message', () => {
  const prompt = titlePrompt('Fix the composer')
  const args = modelArgs('claude', null, prompt, 'mac')
  expect(args).not.toContain('--system-prompt')
  expect(args.filter((arg) => arg === prompt)).toHaveLength(1)
  expect(args.slice(-2)).toEqual(['--', prompt])
})

it('omits unsupported instruction overrides from shared model arguments', () => {
  expect(modelArgs('claude', null, 'P', 'mac')).not.toContain('--setting-sources')
  expect(modelArgs('codex', null, 'P', 'mac')).not.toContain('project_doc_max_bytes=0')
})

it('disables command execution for auxiliary model requests', () => {
  const claude = modelArgs('claude', null, 'P', 'mac')
  expect(claude.slice(claude.indexOf('--tools'), claude.indexOf('--tools') + 2)).toEqual([
    '--tools',
    ''
  ])
  const codex = modelArgs('codex', null, 'P', 'mac')
  expect(codex.slice(codex.indexOf('--sandbox'), codex.indexOf('--sandbox') + 2)).toEqual([
    '--sandbox',
    'read-only'
  ])
  expect(codex).toEqual(
    expect.arrayContaining([
      '--ignore-user-config',
      '--ignore-rules',
      'features.shell_tool=false',
      'features.unified_exec=false'
    ])
  )
})

it('names a fork of a long chat within the limit, cut at a word and never through a character', () => {
  const name = forkName(`${'word '.repeat(14)}😀😀 tail`)
  expect(name.length).toBeLessThanOrEqual(SESSION_NAME_MAX_CHARS)
  expect(name).toMatch(/^Fork of word( word)*…$/)
  expect(name.isWellFormed()).toBe(true)
  // U+0958 is excluded from composition: NFC turns each into two code units.
  expect(forkName('\u0958'.repeat(60)).normalize('NFC').length).toBeLessThanOrEqual(
    SESSION_NAME_MAX_CHARS
  )
})
