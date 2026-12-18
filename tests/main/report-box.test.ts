import { dialog, type MessageBoxOptions } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { recordExit } from '../../src/main/exit-log'
import { testCopyReportLine } from '../../src/main/presence'
import { showBoxOrLog } from '../../src/main/report-box'

vi.mock('electron', () => ({
  dialog: { showMessageBox: vi.fn(async () => ({ response: 0, checkboxChecked: false })) }
}))
vi.mock('../../src/main/exit-log', () => ({ recordExit: vi.fn() }))
afterEach(() => {
  vi.clearAllMocks()
})

const problem: MessageBoxOptions = {
  type: 'error',
  message: 'Moly Lab could not keep this problem for the next launch.\n\nDisk full',
  detail: 'ENOSPC "state.json"'
}

it('in hidden mode opens no box and logs the marker with the message on one parseable line', async () => {
  const open = vi.fn()
  await showBoxOrLog(problem, true, open)
  expect(open).not.toHaveBeenCalled()
  expect(dialog.showMessageBox).not.toHaveBeenCalled()
  expect(recordExit).toHaveBeenCalledOnce()
  const [marker, logged] = vi.mocked(recordExit).mock.calls[0]
  expect(marker).toBe(testCopyReportLine)
  expect(logged).not.toContain('\n')
  expect(JSON.parse(String(logged))).toBe(`${problem.message}\n\n${problem.detail}`)
})

it('outside hidden mode waits for an app-modal box and logs nothing', async () => {
  await showBoxOrLog(problem, false)
  expect(dialog.showMessageBox).toHaveBeenCalledWith(problem)
  expect(recordExit).not.toHaveBeenCalled()
})
