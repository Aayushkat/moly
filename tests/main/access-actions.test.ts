import { shell } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import {
  askAccessAgain,
  openAccessSettings,
  settingsUrl
} from '../../src/main/folder-access/access-actions'
import { runFile } from '../../src/main/process/spawn'
import type { WatchedService } from '../../src/shared/types'

vi.mock('electron', () => ({ shell: { openExternal: vi.fn() } }))
vi.mock('../../src/main/process/spawn', () => ({ runFile: vi.fn() }))

afterEach(() => vi.mocked(runFile).mockReset())

it('resets only the refused folder’s service for Moly', async () => {
  vi.mocked(runFile).mockResolvedValue({ stdout: '', stderr: '' })
  await askAccessAgain('SystemPolicyDownloadsFolder', 'dev.molylab.app')
  expect(runFile).toHaveBeenCalledWith(
    '/usr/bin/tccutil',
    ['reset', 'SystemPolicyDownloadsFolder', 'dev.molylab.app'],
    expect.anything()
  )
})

it.each(['SystemPolicyAllFiles', 'All', 'toString'])(
  'never runs tccutil for %s, which is no single folder',
  async (service) => {
    await expect(askAccessAgain(service as WatchedService, 'dev.molylab.app')).rejects.toThrow(
      'Ask again works only for the Desktop, Documents and Downloads folders.'
    )
    expect(runFile).not.toHaveBeenCalled()
  }
)

it('says the reset failed instead of claiming it worked', async () => {
  vi.mocked(runFile).mockRejectedValue(new Error('tccutil: Failed to reset'))
  await expect(askAccessAgain('SystemPolicyDesktopFolder', 'dev.molylab.app')).rejects.toThrow(
    'macOS did not reset access to your Desktop folder, so it will not ask again. Allow it in System Settings instead.'
  )
})

it('opens Files and Folders for a folder and Full Disk Access for the whole disk', () => {
  expect(settingsUrl('SystemPolicyDocumentsFolder')).toBe(
    'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders'
  )
  expect(settingsUrl('SystemPolicyAllFiles')).toBe(
    'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'
  )
})

it('says System Settings did not open and how to reach it by hand', async () => {
  vi.mocked(shell.openExternal).mockRejectedValue(new Error('no handler'))
  await expect(openAccessSettings('SystemPolicyDesktopFolder')).rejects.toThrow(
    'Could not open System Settings. Open it from the Apple menu and go to Privacy & Security.'
  )
})
