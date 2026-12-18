import { app, dialog } from 'electron'
import { messageOf } from '../shared/errors'
import { t } from '../renderer/src/strings/t'
import { showBoxOrLog } from './report-box'

// The one place a failed start is handled: the user is told why and the app exits instead of
// running half started.
export function runStartup(start: () => Promise<void>, hidden: boolean): Promise<void> {
  return start().catch(async (error: unknown) => {
    try {
      if (hidden) console.error('Starting the app failed', error)
      await showBoxOrLog(
        { type: 'error', message: t('errors.startupFailed'), detail: messageOf(error) },
        hidden,
        (box) => dialog.showErrorBox(box.message, box.detail ?? '')
      )
    } finally {
      app.exit(1)
    }
  })
}
