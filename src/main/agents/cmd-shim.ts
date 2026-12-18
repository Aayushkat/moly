import { win32 } from 'node:path'
import { splitLines } from '../../shared/lines'

export type ShimTarget =
  { kind: 'exe'; path: string } | { kind: 'node'; script: string; besideNode: string }

// A relative path with nothing cmd would expand, split or redirect, and no drive or stream colon.
const TARGET_PATTERN = '([^%"&|<>^():\\\\/\\x00-\\x1f][^%"&|<>^():\\x00-\\x1f]*)'
const VALUE_PATTERN = '[^"\\x00-\\x1f]*'
// Markers with no regex or cmd meaning, so they pass through escaping unchanged.
const TARGET = '\u0001'
const VALUE = '\u0002'

// Each template line is matched whole and case-insensitively; a space stands for any run of blanks.
// Only TARGET, the launched file, and VALUE, a NODE_PATH that is never applied, are free.
const NPM_PROLOGUE = [
  '@ECHO off',
  'GOTO start',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  ':start',
  'SETLOCAL',
  'CALL :find_dp0'
]
const NPM_NODE = [
  ...NPM_PROLOGUE,
  'IF EXIST "%dp0%\\node.exe" (',
  'SET "_prog=%dp0%\\node.exe"',
  ') ELSE (',
  'SET "_prog=node"',
  'SET PATHEXT=%PATHEXT:;.JS;=;%',
  ')',
  `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%" "%dp0%\\${TARGET}" %*`
]
const NPM_DIRECT = [...NPM_PROLOGUE, `"%dp0%\\${TARGET}" %*`]
const NPM_DIRECT_SHORT = ['@ECHO off', `"%~dp0${TARGET}" %*`]
const PNPM_NODE_PATH = [
  '@IF NOT DEFINED NODE_PATH (',
  `@SET "NODE_PATH=${VALUE}"`,
  ') ELSE (',
  `@SET "NODE_PATH=${VALUE};%NODE_PATH%"`,
  ')'
]
const PNPM_NODE = [
  '@IF EXIST "%~dp0\\node.exe" (',
  `"%~dp0\\node.exe" "%~dp0\\${TARGET}" %*`,
  ') ELSE (',
  '@SET PATHEXT=%PATHEXT:;.JS;=;%',
  `node "%~dp0\\${TARGET}" %*`,
  ')'
]
const PNPM_DIRECT = [`@"%~dp0\\${TARGET}" %*`]

const TEMPLATES = [
  NPM_NODE,
  NPM_DIRECT,
  NPM_DIRECT_SHORT,
  ['@SETLOCAL', ...PNPM_NODE],
  ['@SETLOCAL', ...PNPM_NODE_PATH, ...PNPM_NODE],
  ['@SETLOCAL', ...PNPM_DIRECT]
].map((lines) => lines.map(linePattern))

function linePattern(line: string): RegExp {
  const escaped = line
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/ +/g, '[ \\t]+')
    .replaceAll(TARGET, TARGET_PATTERN)
    .replaceAll(VALUE, VALUE_PATTERN)
  return new RegExp(`^${escaped}$`, 'i')
}

const NODE_SCRIPT = new Set(['.js', '.cjs', '.mjs'])

/** What an npm or pnpm `.cmd` launcher at `shimPath` starts; null for any other body or target. */
export function parseCmdShim(body: string, shimPath: string): ShimTarget | null {
  const lines = splitLines(body)
    .map((line) => line.trim())
    .filter((line) => line !== '')
  for (const template of TEMPLATES) {
    if (template.length !== lines.length) continue
    const targets = new Set<string>()
    const matched = template.every((pattern, index) => {
      const match = pattern.exec(lines[index] ?? '')
      if (match?.[1] !== undefined) targets.add(match[1])
      return match !== null
    })
    const [target] = targets
    if (matched && target !== undefined && targets.size === 1) return shimTarget(target, shimPath)
  }
  return null
}

function shimTarget(target: string, shimPath: string): ShimTarget | null {
  const folder = win32.dirname(shimPath)
  const path = win32.resolve(folder, target)
  const extension = win32.extname(target).toLowerCase()
  if (extension === '.exe') return { kind: 'exe', path }
  if (NODE_SCRIPT.has(extension))
    return { kind: 'node', script: path, besideNode: win32.join(folder, 'node.exe') }
  return null
}
