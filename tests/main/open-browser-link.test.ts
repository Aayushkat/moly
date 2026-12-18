import { afterEach, expect, it, vi } from 'vitest'
import { app, shell } from 'electron'
import { EventEmitter } from 'node:events'
import { execFile, spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { openBrowserLink } from '../../src/main/open-browser-link'
import { t } from '../../src/renderer/src/strings/t'

vi.mock('electron', () => ({
  app: {
    getApplicationInfoForProtocol: vi.fn(async () => ({ path: '/Applications/Browser.app' }))
  },
  shell: { openExternal: vi.fn(async () => undefined), openPath: vi.fn() }
}))
const system = vi.hoisted(() => ({ platform: 'mac' as 'mac' | 'windows' }))
vi.mock('../../src/main/platform', () => ({
  get platform() {
    return system.platform
  }
}))
vi.mock('node:fs/promises', () => ({ stat: vi.fn(async () => ({ isFile: () => true })) }))
vi.mock('node:child_process', () => ({
  execFile: vi.fn((_file, _args, _options, callback) => callback(null, '', '')),
  spawn: vi.fn()
}))
afterEach(() => {
  system.platform = 'mac'
  vi.clearAllMocks()
})

it.each(['http://example.com', 'https://example.com'])('opens %s externally', async (url) => {
  await openBrowserLink(url)
  expect(shell.openExternal).toHaveBeenCalledWith(url)
  expect(execFile).not.toHaveBeenCalled()
})

it.each(['html', 'command', 'sh'])(
  'opens .%s in the default browser, never the file handler',
  async (extension) => {
    const url = `file:///tmp/my%20file.${extension}#section`
    await openBrowserLink(url)
    expect(stat).toHaveBeenCalledWith(`/tmp/my file.${extension}`)
    expect(app.getApplicationInfoForProtocol).toHaveBeenCalledWith('https://example.com')
    expect(execFile).toHaveBeenCalledWith(
      '/usr/bin/open',
      ['-a', '/Applications/Browser.app', 'file:///tmp/my%20file.' + extension + '#section'],
      { cwd: '/var/empty', timeout: 10_000 },
      expect.any(Function)
    )
    expect(shell.openExternal).not.toHaveBeenCalled()
    expect(shell.openPath).not.toHaveBeenCalled()
  }
)

it.each(['ENOENT', 'ENOTDIR'])(
  'reports a missing file (%s) without opening anything',
  async (code) => {
    vi.mocked(stat).mockRejectedValueOnce(Object.assign(new Error('detail'), { code }))
    await expect(openBrowserLink('file:///tmp/missing.html')).rejects.toThrow(
      'The linked file does not exist'
    )
    expect(execFile).not.toHaveBeenCalled()
    expect(shell.openExternal).not.toHaveBeenCalled()
  }
)

it('reports inaccessible files', async () => {
  vi.mocked(stat).mockRejectedValueOnce(Object.assign(new Error('detail'), { code: 'EACCES' }))
  await expect(openBrowserLink('file:///tmp/private.html')).rejects.toThrow(
    'Could not open the link in your browser'
  )
  expect(execFile).not.toHaveBeenCalled()
})

it('reports browser lookup failures without falling back to a file handler', async () => {
  vi.mocked(app.getApplicationInfoForProtocol).mockRejectedValueOnce(new Error('detail'))
  await expect(openBrowserLink('file:///tmp/a.html')).rejects.toThrow(
    'Could not open the link in your browser'
  )
  expect(execFile).not.toHaveBeenCalled()
  expect(shell.openExternal).not.toHaveBeenCalled()
})

it('reports launch failures', async () => {
  vi.mocked(execFile).mockImplementationOnce(() => {
    throw new Error('detail')
  })
  await expect(openBrowserLink('file:///tmp/a.html')).rejects.toThrow(
    'Could not open the link in your browser'
  )
})

it.each(['javascript:alert(1)', 'file://remote/tmp/a', 'file:///tmp/a%00.html'])(
  'rejects unsafe URL %s',
  async (url) => {
    await expect(openBrowserLink(url)).rejects.toThrow('Could not open the link in your browser')
    expect(execFile).not.toHaveBeenCalled()
    expect(shell.openExternal).not.toHaveBeenCalled()
  }
)

it.each([
  ['a folder or app bundle', 'file:///Applications/Tool.app', false],
  ['a link file', 'file:///tmp/site.webloc', true]
])('refuses %s', async (_, url, isFile) => {
  vi.mocked(stat).mockResolvedValueOnce({ isFile: () => isFile } as Awaited<
    ReturnType<typeof stat>
  >)
  await expect(openBrowserLink(url)).rejects.toThrow(t('chat.openLinkFailed'))
  expect(execFile).not.toHaveBeenCalled()
})

it('starts the browser executable with the file URL on Windows, without open', async () => {
  system.platform = 'windows'
  vi.mocked(app.getApplicationInfoForProtocol).mockResolvedValueOnce({
    path: 'C:\\Program Files\\B\\b.exe'
  } as Awaited<ReturnType<typeof app.getApplicationInfoForProtocol>>)
  const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
  vi.mocked(spawn).mockImplementationOnce(() => {
    queueMicrotask(() => child.emit('spawn'))
    return child as never
  })
  await openBrowserLink('file:///tmp/a.html#s')
  expect(spawn).toHaveBeenCalledWith(
    'C:\\Program Files\\B\\b.exe',
    ['file:///tmp/a.html#s'],
    expect.objectContaining({ stdio: 'ignore', windowsHide: false })
  )
  expect(execFile).not.toHaveBeenCalled()
})
