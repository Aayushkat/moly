import { describe, expect, it, vi } from 'vitest'
import {
  installScript,
  installSleepPermission,
  removeSleepPermission,
  sleepPermissionAllowed,
  type RunProgram
} from '../../../src/main/lid/sleep-permission'
import { tEnglish } from '../../../src/renderer/src/strings/t'

const signal = new AbortController().signal

function exited(
  code: number | string | null,
  stderr = '',
  signal: string | null = null
): Error & { code: number | string | null; stderr: string; signal: string | null } {
  return Object.assign(new Error('Command failed'), { code, stderr, signal })
}

describe('installSleepPermission', () => {
  it('runs the install script through osascript as arguments, with the prompt text', async () => {
    const run = vi.fn<RunProgram>()
    await expect(installSleepPermission(run, signal, 'anna')).resolves.toBe('done')
    expect(run).toHaveBeenCalledWith(
      '/usr/bin/osascript',
      [
        '-e',
        'on run argv',
        '-e',
        'do shell script (item 1 of argv) with prompt (item 2 of argv) with administrator privileges',
        '-e',
        'end run',
        installScript('anna'),
        tEnglish('settings.macSleepPermissionPrompt')
      ],
      { signal }
    )
  })

  it('tells a dismissed prompt apart from a failure', async () => {
    const run = vi.fn<RunProgram>(() =>
      Promise.reject(exited(1, '0:94: execution error: User canceled. (-128)\n'))
    )
    await expect(installSleepPermission(run, signal, 'anna')).resolves.toBe('cancelled')
  })

  it('takes a prompt closed by Quit as cancelled, not as a failure', async () => {
    const quit = new AbortController()
    const run = vi.fn<RunProgram>(() => {
      quit.abort()
      return Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    })
    await expect(installSleepPermission(run, quit.signal, 'anna')).resolves.toBe('cancelled')
  })

  it('fails with what the script printed, without osascript’s wrapping', async () => {
    const run = vi.fn<RunProgram>(() =>
      Promise.reject(exited(1, '0:94: execution error: visudo: syntax error (1)\n'))
    )
    await expect(installSleepPermission(run, signal, 'anna')).rejects.toThrow(
      tEnglish('errors.macSleepPermissionFailed', { detail: 'visudo: syntax error' })
    )
  })

  it('names the start error when osascript does not run', async () => {
    const run = vi.fn<RunProgram>(() => Promise.reject(exited('ENOENT')))
    await expect(installSleepPermission(run, signal, 'anna')).rejects.toThrow(
      tEnglish('errors.macSleepPermissionFailed', { detail: 'ENOENT' })
    )
  })

  it('refuses an unsafe user name before any prompt', async () => {
    const run = vi.fn<RunProgram>()
    await expect(installSleepPermission(run, signal, 'anna,root')).rejects.toThrow(
      tEnglish('errors.macUserNameUnsafe', { user: 'anna,root' })
    )
    expect(run).not.toHaveBeenCalled()
  })
})

describe('installScript', () => {
  it('checks, owns, locks and moves a temporary file, removing it on any exit', () => {
    expect(installScript('anna')).toBe(
      [
        'tmp=$(/usr/bin/mktemp /tmp/molylab-lid.XXXXXX) || exit 1',
        `trap '/bin/rm -f "$tmp"' EXIT`,
        [
          'printf %s \'anna ALL=(root) NOPASSWD: /usr/bin/pmset -a disablesleep 1, /usr/bin/pmset -a disablesleep 0\n\' > "$tmp"',
          '/usr/sbin/visudo -c -f "$tmp"',
          '/usr/sbin/chown root:wheel "$tmp"',
          '/bin/chmod 0440 "$tmp"',
          '/bin/mv -f "$tmp" \'/etc/sudoers.d/molylab-lid\''
        ].join(' && ')
      ].join('\n')
    )
  })
})

describe('removeSleepPermission', () => {
  it('deletes the drop-in through the administrator prompt', async () => {
    const run = vi.fn<RunProgram>()
    await expect(removeSleepPermission(run, false, signal)).resolves.toBe('done')
    expect(run.mock.calls[0]?.[1].at(-2)).toBe("/bin/rm -f '/etc/sudoers.d/molylab-lid'")
  })

  it('switches sleep back on first while Moly holds it off', async () => {
    const run = vi.fn<RunProgram>()
    await removeSleepPermission(run, true, signal)
    expect(run.mock.calls[0]?.[1].at(-2)).toBe(
      "/usr/bin/pmset -a disablesleep 0 && /bin/rm -f '/etc/sudoers.d/molylab-lid'"
    )
  })

  it('tells a dismissed prompt apart from a failure', async () => {
    const run = vi.fn<RunProgram>(() =>
      Promise.reject(exited(1, 'execution error: User canceled. (-128)'))
    )
    await expect(removeSleepPermission(run, false, signal)).resolves.toBe('cancelled')
  })
})

describe('sleepPermissionAllowed', () => {
  const installed = (path: string): boolean => path === '/etc/sudoers.d/molylab-lid'

  it('asks sudo, setting aside a cached password and never prompting, for both switches', async () => {
    const run = vi.fn<RunProgram>()
    await expect(sleepPermissionAllowed(run, installed)).resolves.toBe(true)
    expect(run.mock.calls.map(([file, args]) => [file, ...args].join(' '))).toEqual([
      '/usr/bin/sudo -k -n -l /usr/bin/pmset -a disablesleep 1',
      '/usr/bin/sudo -k -n -l /usr/bin/pmset -a disablesleep 0'
    ])
  })

  it('is not allowed without Moly’s file, whatever sudo says', async () => {
    const run = vi.fn<RunProgram>()
    await expect(sleepPermissionAllowed(run, () => false)).resolves.toBe(false)
    expect(run).not.toHaveBeenCalled()
  })

  it('is not allowed when sudo refuses or wants a password', async () => {
    const run = vi.fn<RunProgram>(() => Promise.reject(exited(1, 'sudo: a password is required')))
    await expect(sleepPermissionAllowed(run, installed)).resolves.toBe(false)
  })

  it('fails when sudo cannot be asked', async () => {
    const run = vi.fn<RunProgram>(() => Promise.reject(exited(null, '', 'SIGTERM')))
    await expect(sleepPermissionAllowed(run, installed)).rejects.toThrow(
      tEnglish('errors.macSleepPermissionUnreadable', { code: 'SIGTERM' })
    )
  })
})
