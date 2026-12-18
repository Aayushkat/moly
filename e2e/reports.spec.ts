import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { testCopyReportLine } from '../src/main/presence'
import { t } from '../src/renderer/src/strings/t'
import { close, expectCleanExitLog, launch, readExitLog } from './launch'

test('a copy that reports a problem fails its test unless the test declares the message', async () => {
  const launched = await launch()
  const userData = join(launched.dir, 'user-data')
  const stateFile = join(userData, 'state.json')
  const message = t('errors.stateSaveFailed', { path: stateFile, code: 'EISDIR' })
  // Declared once the copy reported it, so an earlier failure is not replaced by a missing report.
  const reported: string[] = []
  try {
    // A directory where the state file is renamed into place fails the write and nothing else in
    // the user data folder, so the exit log stays writable.
    await rm(stateFile)
    await mkdir(stateFile)
    await launched.page.evaluate(() => window.moly.createSpace('Unsaved'))
    await expect.poll(() => readExitLog(userData)).toContain(testCopyReportLine)
    reported.push(message)
    expect(() => expectCleanExitLog(userData)).toThrow(message)
  } finally {
    // A copy that cannot save its state does not quit.
    await rm(stateFile, { recursive: true, force: true })
    await close(launched, { reported })
  }
})
