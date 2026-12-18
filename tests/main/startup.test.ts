import { app, dialog } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { recordExit } from '../../src/main/exit-log'
import { testCopyReportLine } from '../../src/main/presence'
import { runStartup } from '../../src/main/startup'
import { t } from '../../src/renderer/src/strings/t'

vi.mock('electron', () => ({
  app: { exit: vi.fn() },
  dialog: { showErrorBox: vi.fn(), showMessageBox: vi.fn(() => new Promise(() => {})) }
}))
vi.mock('../../src/main/exit-log', () => ({ recordExit: vi.fn() }))
afterEach(() => {
  vi.clearAllMocks()
})

const failed = (): Promise<void> => Promise.reject(new Error('window did not load'))

it('a start that fails shows startupFailed with the reason, then exits', async () => {
  await runStartup(failed, false)
  expect(dialog.showErrorBox).toHaveBeenCalledWith(t('errors.startupFailed'), 'window did not load')
  expect(app.exit).toHaveBeenCalledWith(1)
})

it('in hidden mode a failed start opens no box, logs its reason with the marker and exits', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  await runStartup(failed, true)
  expect(logged).toHaveBeenCalledWith('Starting the app failed', new Error('window did not load'))
  expect(dialog.showErrorBox).not.toHaveBeenCalled()
  expect(dialog.showMessageBox).not.toHaveBeenCalled()
  expect(recordExit).toHaveBeenCalledWith(
    testCopyReportLine,
    JSON.stringify(`${t('errors.startupFailed')}\n\nwindow did not load`)
  )
  expect(app.exit).toHaveBeenCalledWith(1)
})
