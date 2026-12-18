import type { IpcMainInvokeEvent } from 'electron'
import { t } from '../renderer/src/strings/t'

export function assertAppSender(event: IpcMainInvokeEvent, appWebContentsId: number | null): void {
  if (event.sender.id !== appWebContentsId || event.senderFrame !== event.sender.mainFrame)
    throw new Error(t('errors.ipc.sender'))
}
