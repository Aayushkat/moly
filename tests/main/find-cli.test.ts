import { expect, it } from 'vitest'
import { executableNames } from '../../src/main/agents/cli-command'
import { cliSearchFolders, findCli, type FindCliDeps } from '../../src/main/agents/find-cli'
import { t } from '../../src/renderer/src/strings/t'
import { NPM_NODE } from '../fixtures/cmd-shims'

const HOME = 'C:\\Users\\a'
const NPM = `${HOME}\\AppData\\Roaming\\npm`
const CODEX_BIN = `${HOME}\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin`
const CODEX_JS = `${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`

/** A Windows disk holding `files` (path → text), compared case-insensitively. */
function windows(files: Record<string, string>, extra: Partial<FindCliDeps> = {}): FindCliDeps {
  const disk = new Map(Object.entries(files).map(([path, text]) => [path.toLowerCase(), text]))
  return {
    platform: 'windows',
    env: {
      PATHEXT: '.COM;.EXE;.BAT;.CMD;.VBS;.JS',
      APPDATA: `${HOME}\\AppData\\Roaming`,
      LOCALAPPDATA: `${HOME}\\AppData\\Local`
    },
    realHome: HOME,
    isFile: async (path) => disk.has(path.toLowerCase()),
    readText: async (path) => {
      const text = disk.get(path.toLowerCase())
      if (text === undefined) throw new Error(`ENOENT: ${path}`)
      return text
    },
    ...extra
  }
}

it.each([
  ['claude', `${HOME}\\.local\\bin\\claude.exe`],
  ['codex', `${CODEX_BIN}\\codex.exe`],
  ['grok', `${HOME}\\.grok\\bin\\grok.exe`]
])("finds %s in its installer's folder when PATH lacks it", async (bin, exe) => {
  expect(await findCli(bin, 'C:\\Windows\\System32', windows({ [exe]: '' }))).toEqual({
    command: exe,
    args: []
  })
})

it('takes the .exe or the .cmd of one folder in the order PATHEXT lists them', async () => {
  const script = 'C:\\tools\\node_modules\\@openai\\codex\\bin\\codex.js'
  const files = { 'C:\\tools\\codex.exe': '', 'C:\\tools\\codex.cmd': NPM_NODE, [script]: '' }
  const exe = { command: 'C:\\tools\\codex.exe', args: [] }
  expect(await findCli('codex', 'C:\\tools', windows(files))).toEqual(exe)
  const cmdFirst = windows(
    { ...files, 'C:\\tools\\node.exe': '' },
    { env: { PATHEXT: '.CMD;.EXE' } }
  )
  expect(await findCli('codex', 'C:\\tools', cmdFirst)).toEqual({
    command: 'C:\\tools\\node.exe',
    args: [script]
  })
})

it("skips Moly's shims folder whatever its letter case", async () => {
  const deps = windows(
    { 'C:\\Users\\a\\Moly\\shims\\claude.exe': '', 'C:\\tools\\claude.exe': '' },
    { skipFolder: 'c:\\users\\A\\MOLY\\Shims\\' }
  )
  expect(await findCli('claude', 'C:\\Users\\a\\Moly\\shims;C:\\tools', deps)).toEqual({
    command: 'C:\\tools\\claude.exe',
    args: []
  })
})

it('starts an npm codex.cmd as the node.exe beside it with codex.js', async () => {
  const deps = windows({
    [`${NPM}\\codex.cmd`]: NPM_NODE,
    [`${NPM}\\node.exe`]: '',
    [CODEX_JS]: ''
  })
  expect(await findCli('codex', '', deps)).toEqual({
    command: `${NPM}\\node.exe`,
    args: [CODEX_JS]
  })
})

it('takes node.exe from PATH when none sits beside the launcher', async () => {
  const deps = windows({
    [`${NPM}\\codex.cmd`]: NPM_NODE,
    [CODEX_JS]: '',
    'C:\\Program Files\\nodejs\\node.exe': '',
    'C:\\Program Files\\nodejs\\node.cmd': '@echo off\r\nexit 1\r\n'
  })
  expect(await findCli('codex', 'C:\\Program Files\\nodejs', deps)).toEqual({
    command: 'C:\\Program Files\\nodejs\\node.exe',
    args: [CODEX_JS]
  })
})

it('says node.exe is missing when an npm launcher has no node to run it', async () => {
  const deps = windows({ [`${NPM}\\codex.cmd`]: NPM_NODE, [CODEX_JS]: '' })
  await expect(findCli('codex', 'C:\\tools', deps)).rejects.toThrow(
    t('errors.cliNeedsNode', { bin: 'codex' })
  )
})

it('refuses an unknown .cmd without looking further', async () => {
  const deps = windows({
    'C:\\first\\claude.cmd': '@echo off\r\necho hi\r\n',
    'C:\\later\\claude.exe': ''
  })
  await expect(findCli('claude', 'C:\\first;C:\\later', deps)).rejects.toThrow(
    t('errors.cliLauncherUnsupported', { bin: 'claude', path: 'C:\\first\\claude.cmd' })
  )
})

it('says when a launcher points to a file that is gone', async () => {
  const deps = windows({ [`${NPM}\\codex.cmd`]: NPM_NODE, [`${NPM}\\node.exe`]: '' })
  await expect(findCli('codex', '', deps)).rejects.toThrow(
    t('errors.cliLauncherTargetMissing', { bin: 'codex', path: `${NPM}\\codex.cmd` })
  )
})

it('is null when no folder holds the CLI, and never takes the bare name on Windows', async () => {
  const deps = windows({ 'C:\\tools\\grok': '#!/bin/sh\n' })
  expect(await findCli('grok', 'C:\\tools;relative\\bin', deps)).toBeNull()
})

it('names every folder it looks in, in order and once each, so a miss can say where it looked', () => {
  const deps = windows({}, { skipFolder: 'C:\\Moly\\shims' })
  const path = ['C:\\tools', 'relative\\bin', 'c:\\moly\\SHIMS', 'c:\\TOOLS', `${NPM}`].join(';')
  expect(cliSearchFolders(path, deps)).toEqual([
    'C:\\tools',
    NPM,
    `${HOME}\\.local\\bin`,
    CODEX_BIN,
    `${HOME}\\.grok\\bin`
  ])
})

it('macOS takes the bare name from PATH as before, with no vendor folders', async () => {
  const deps: FindCliDeps = {
    platform: 'mac',
    env: { PATHEXT: '.EXE' },
    realHome: '/Users/a',
    isFile: async (path) => ['/opt/bin/claude', '/Users/a/.local/bin/codex'].includes(path),
    readText: async () => {
      throw new Error('never read on macOS')
    }
  }
  expect(await findCli('claude', 'relative:/usr/bin:/opt/bin', deps)).toEqual({
    command: '/opt/bin/claude',
    args: []
  })
  expect(await findCli('codex', '/usr/bin', deps)).toBeNull()
})

it.each([
  ['claude', undefined, ['claude.exe', 'claude.bat', 'claude.cmd']],
  ['claude', '.CMD;.exe;.Exe;.ps1', ['claude.cmd', 'claude.exe']],
  ['node.exe', '.CMD', ['node.exe']]
])('executableNames(%s, PATHEXT %s) on Windows', (bin, pathExt, names) => {
  expect(executableNames(bin, 'windows', pathExt)).toEqual(names)
})
