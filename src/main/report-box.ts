import { dialog, type MessageBoxOptions } from 'electron'
import { recordExit } from './exit-log'
import { testCopyReportLine } from './presence'

// A hidden test copy opens no error, warning or startup box: one on its invisible window still
// reached the author's screen. The message goes to the exit log instead.
export async function showBoxOrLog(
  options: MessageBoxOptions,
  hidden: boolean,
  open: (options: MessageBoxOptions) => Promise<unknown> | void = (box) =>
    dialog.showMessageBox(box)
): Promise<void> {
  if (!hidden) {
    await open(options)
    return
  }
  const text =
    options.detail === undefined ? options.message : `${options.message}\n\n${options.detail}`
  recordExit(testCopyReportLine, JSON.stringify(text))
}
