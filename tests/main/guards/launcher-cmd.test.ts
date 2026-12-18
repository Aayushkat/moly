import { expect, it } from 'vitest'
import { cmdEcho, cmdLauncher, cmdPath } from '../../../src/main/guards/launcher-cmd'

// The .cmd text follows documented cmd behaviour and is not executed on macOS; it is checked by hand
// on Windows.

const APP = 'C:\\Users\\A\\AppData\\Local\\Programs\\Moly Lab'

it('writes the gh launcher with CRLF, its folder read in a label called without arguments, and no caller data but %*', () => {
  const text = cmdLauncher({
    runner: `${APP}\\Moly Lab.exe`,
    policy: `${APP}\\resources\\app.asar\\out\\main\\guard-policy.js`,
    name: 'gh',
    ownDir: 'C:\\Users\\A\\molylab\\shims',
    unavailable: 'Not checked (retry).'
  })
  const runner = '%MOLY_GUARD_DIR%..\\..\\AppData\\Local\\Programs\\Moly Lab\\Moly Lab.exe'
  const policy =
    '%MOLY_GUARD_DIR%..\\..\\AppData\\Local\\Programs\\Moly Lab\\resources\\app.asar\\out\\main\\guard-policy.js'
  expect(text).toBe(
    [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      'call :own_dir',
      `if not exist "${runner}" (echo Not checked ^(retry^). 1>&2 & exit /b 126)`,
      'set "MOLY_GUARD_NODE_OPTIONS="',
      `if defined NODE_OPTIONS for /f "tokens=1* delims==" %%A in ('set NODE_OPTIONS') do if /i "%%A"=="NODE_OPTIONS" set "MOLY_GUARD_NODE_OPTIONS=%%B"`,
      'set "NODE_OPTIONS="',
      'set "ELECTRON_RUN_AS_NODE=1"',
      `"${runner}" "${policy}" run gh "%MOLY_GUARD_DIR%." %*`,
      'exit /b %ERRORLEVEL%',
      ':own_dir',
      'set "MOLY_GUARD_DIR=%~dp0"',
      'exit /b 0',
      ''
    ].join('\r\n')
  )
})

it('writes a path under a non-ASCII profile relative to the launcher, so the profile name drops out', () => {
  expect(
    cmdPath(
      'C:\\Users\\Олена\\AppData\\Local\\Programs\\Moly Lab\\Moly Lab.exe',
      'C:\\Users\\Олена\\molylab\\shims'
    )
  ).toBe('%MOLY_GUARD_DIR%..\\..\\AppData\\Local\\Programs\\Moly Lab\\Moly Lab.exe')
})

it('writes a path on another drive absolute, and refuses one cmd cannot read', () => {
  expect(cmdPath('D:\\Apps\\Moly Lab.exe', 'C:\\Users\\A\\molylab\\shims')).toBe(
    'D:\\Apps\\Moly Lab.exe'
  )
  expect(cmdPath('D:\\Програми\\Moly Lab.exe', 'C:\\Users\\A\\molylab\\shims')).toBeNull()
  expect(cmdPath('D:\\a"b\\Moly Lab.exe', 'C:\\Users\\A\\molylab\\shims')).toBeNull()
})

it('doubles % in a path', () => {
  expect(cmdPath('C:\\100%\\x.exe', 'C:\\shims')).toBe('%MOLY_GUARD_DIR%..\\100%%\\x.exe')
  expect(cmdPath('D:\\100%\\x.exe', 'C:\\shims')).toBe('D:\\100%%\\x.exe')
})

it('escapes what cmd would read in an echo', () => {
  expect(cmdEcho('a & b (100%) | <c> ^')).toBe('a ^& b ^(100%%^) ^| ^<c^> ^^')
})

it('fails with a clear message instead of writing a launcher that cannot run', () => {
  expect(() =>
    cmdLauncher({
      runner: 'D:\\Програми\\Moly Lab.exe',
      policy: 'D:\\Програми\\guard-policy.js',
      name: 'gh',
      ownDir: 'C:\\Users\\A\\molylab\\shims',
      unavailable: 'x'
    })
  ).toThrow('Windows command files cannot carry the path D:\\Програми\\Moly Lab.exe.')
})
