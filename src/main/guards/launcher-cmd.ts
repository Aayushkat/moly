import { win32 } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import type { GuardName } from './decide'

// Set by `call :own_dir` to the launcher's folder with a trailing '\'. `%~dp0` is read there, inside a
// called label without arguments: at the top level cmd resolves it wrongly for a file found through
// PATH and called with a quoted name, and passing %* through `call` would expand `%` in the caller's
// arguments a second time and double their `^`. run-real.ts keeps it from the real program.
const OWN_DIR = '%MOLY_GUARD_DIR%'

/**
 * How a `.cmd` names `target`: relative to its own folder when both are on one drive, else absolute;
 * `%` doubled. Null when the text would still hold a non-ASCII character or a `"`: cmd reads a batch
 * file in the console's code page, while its own folder comes from the UTF-16 command line.
 */
export function cmdPath(target: string, ownDir: string): string | null {
  const sameRoot = win32.parse(target).root.toLowerCase() === win32.parse(ownDir).root.toLowerCase()
  const path = sameRoot ? win32.relative(ownDir, target) : target
  if (/[^\x20-\x7e]|"/.test(path)) return null
  const escaped = path.replaceAll('%', '%%')
  return sameRoot ? `${OWN_DIR}${escaped}` : escaped
}

/** `text` as one `echo` argument, inside or outside a parenthesised block. */
export function cmdEcho(text: string): string {
  return text.replaceAll('%', '%%').replace(/[\^&|<>()]/g, '^$&')
}

/**
 * A batch launcher that hands `%*` to the policy's `run` mode, which checks the call, starts the real
 * program and returns its exit code; the file holds no rule and touches no argument. NODE_OPTIONS is
 * moved aside through `for /f`, which hands its value over after the line is parsed, so `&`, `"` or
 * `|` in it never become commands; `run` restores it for the real program. CRLF line endings, ASCII
 * only.
 */
export function cmdLauncher(o: {
  runner: string
  policy: string
  name: GuardName
  ownDir: string
  unavailable: string
}): string {
  const at = (target: string): string => {
    const path = cmdPath(target, o.ownDir)
    if (path === null) throw new Error(t('isolation.launcherPathUnsupported', { path: target }))
    return path
  }
  const runner = at(o.runner)
  const policy = at(o.policy)
  return [
    '@echo off',
    'setlocal DisableDelayedExpansion',
    'call :own_dir',
    `if not exist "${runner}" (echo ${cmdEcho(o.unavailable)} 1>&2 & exit /b 126)`,
    'set "MOLY_GUARD_NODE_OPTIONS="',
    `if defined NODE_OPTIONS for /f "tokens=1* delims==" %%A in ('set NODE_OPTIONS') do if /i "%%A"=="NODE_OPTIONS" set "MOLY_GUARD_NODE_OPTIONS=%%B"`,
    'set "NODE_OPTIONS="',
    'set "ELECTRON_RUN_AS_NODE=1"',
    `"${runner}" "${policy}" run ${o.name} "${OWN_DIR}." %*`,
    'exit /b %ERRORLEVEL%',
    ':own_dir',
    'set "MOLY_GUARD_DIR=%~dp0"',
    'exit /b 0',
    ''
  ].join('\r\n')
}
