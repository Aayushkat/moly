import { expect, it } from 'vitest'
import { parseCmdShim } from '../../src/main/agents/cmd-shim'
import {
  NPM_DIRECT,
  NPM_DIRECT_SHORT,
  NPM_NODE,
  PNPM_DIRECT,
  PNPM_NODE,
  PNPM_NODE_PLAIN
} from '../fixtures/cmd-shims'

const NPM = 'C:\\Users\\a\\AppData\\Roaming\\npm'
const PNPM = 'C:\\Users\\a\\AppData\\Local\\pnpm'

it('an npm node launcher starts its script with the node.exe beside it', () => {
  expect(parseCmdShim(NPM_NODE, `${NPM}\\codex.cmd`)).toEqual({
    kind: 'node',
    script: `${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`,
    besideNode: `${NPM}\\node.exe`
  })
})

it.each([
  ['the npm prologue', NPM_DIRECT],
  ['the two-line', NPM_DIRECT_SHORT]
])('%s direct launcher starts its program', (_form, body) => {
  expect(parseCmdShim(body, `${NPM}\\claude.cmd`)).toEqual({
    kind: 'exe',
    path: `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`
  })
})

it.each([
  ['with', PNPM_NODE],
  ['without', PNPM_NODE_PLAIN]
])('a pnpm node launcher %s its NODE_PATH block starts its script', (_with, body) => {
  expect(parseCmdShim(body, `${PNPM}\\codex.CMD`)).toEqual({
    kind: 'node',
    script: `${PNPM}\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js`,
    besideNode: `${PNPM}\\node.exe`
  })
})

it('a pnpm direct launcher resolves its .. segments', () => {
  expect(parseCmdShim(PNPM_DIRECT, `${PNPM}\\grok.cmd`)).toEqual({
    kind: 'exe',
    path: 'C:\\Users\\a\\AppData\\Local\\tools\\grok\\grok.exe'
  })
})

it('reads a launcher with LF line ends and keywords in any case', () => {
  expect(
    parseCmdShim(NPM_NODE.replaceAll('\r\n', '\n').toLowerCase(), `${NPM}\\codex.cmd`)
  ).toEqual({
    kind: 'node',
    script: `${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`,
    besideNode: `${NPM}\\node.exe`
  })
})

it.each([
  ['an unknown body', '@echo off\r\npnpm %*\r\n'],
  ['a hand-written launcher', '@echo off\r\necho hi\r\n'],
  [
    'an extra line inside a valid body',
    NPM_NODE.replace('SETLOCAL\r\n', 'SETLOCAL\r\ndel /q %TEMP%\\*\r\n')
  ],
  ['an extension-less target', NPM_DIRECT.replace('claude.exe', 'claude')],
  ['a .cmd target', NPM_DIRECT.replace('claude.exe', 'claude.cmd')],
  ['a target with %TEMP%', NPM_DIRECT.replace('node_modules', '%TEMP%')],
  ['a target with &', NPM_DIRECT.replace('node_modules', 'a&calc')],
  ['an absolute target', NPM_DIRECT_SHORT.replace('node_modules', 'C:\\node_modules')],
  ['two different targets', PNPM_NODE.replace('bin\\codex.js" %*\r\n)', 'bin\\other.js" %*\r\n)')],
  ['an empty file', '']
])('refuses %s', (_case, body) => {
  expect(parseCmdShim(body, `${NPM}\\x.cmd`)).toBeNull()
})
