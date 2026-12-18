// Launcher bodies written from the published source of npm's and pnpm's shim generators, with the
// CRLF line ends and blank lines those generators write. None was recorded on Windows.

const crlf = (lines: string[]): string => `${lines.join('\r\n')}\r\n`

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

/** npm, a package bin with a node shebang; `script` is relative to the launcher's folder. */
export function npmNodeShim(script: string): string {
  return crlf([
    ...NPM_PROLOGUE,
    '',
    'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"',
    ') ELSE (',
    '  SET "_prog=node"',
    '  SET PATHEXT=%PATHEXT:;.JS;=;%',
    ')',
    '',
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${script}" %*`
  ])
}

export const NPM_NODE = npmNodeShim('node_modules\\@openai\\codex\\bin\\codex.js')

/** npm, a package bin that is a program of its own. */
export const NPM_DIRECT = crlf([
  ...NPM_PROLOGUE,
  '"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*'
])

/** The two-line direct form. */
export const NPM_DIRECT_SHORT = crlf([
  '@ECHO off',
  '"%~dp0node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe" %*'
])

const PNPM_NODE_PATH = [
  '@IF NOT DEFINED NODE_PATH (',
  '  @SET "NODE_PATH=C:\\Users\\a\\AppData\\Local\\pnpm\\global\\5\\node_modules"',
  ') ELSE (',
  '  @SET "NODE_PATH=C:\\Users\\a\\AppData\\Local\\pnpm\\global\\5\\node_modules;%NODE_PATH%"',
  ')'
]

const PNPM_NODE_BODY = [
  '@IF EXIST "%~dp0\\node.exe" (',
  '  "%~dp0\\node.exe"  "%~dp0\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
  ') ELSE (',
  '  @SET PATHEXT=%PATHEXT:;.JS;=;%',
  '  node  "%~dp0\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
  ')'
]

/** pnpm, a package bin with a node shebang, with and without the NODE_PATH block. */
export const PNPM_NODE = crlf(['@SETLOCAL', ...PNPM_NODE_PATH, ...PNPM_NODE_BODY])
export const PNPM_NODE_PLAIN = crlf(['@SETLOCAL', ...PNPM_NODE_BODY])

/** pnpm, a program of its own reached through `..`. */
export const PNPM_DIRECT = crlf(['@SETLOCAL', '@"%~dp0\\..\\tools\\grok\\grok.exe"   %*'])
