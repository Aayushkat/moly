import { t } from '../../renderer/src/strings/t'
import type { ChatItem, FolderAccess } from '../../shared/types'
import { folderOf } from '../../shared/folder-access'
import type { AccessRefusal } from './tcc-log'

export type FolderNotice = Extract<ChatItem, { kind: 'notice' }> & { folderAccess: FolderAccess }

export type FolderRefusal = Pick<AccessRefusal, 'service' | 'loggedAt'>

function isFolderNotice(item: ChatItem): item is FolderNotice {
  return item.kind === 'notice' && item.folderAccess !== undefined
}

function noticeText({ service, stage }: FolderAccess): string {
  const folder = folderOf(service)
  if (folder === null) return t('folderAccess.refusedAllFiles')
  const vars = { folder: t(`folderAccess.folders.${folder}`) }
  return t(stage === undefined ? 'folderAccess.refused' : `folderAccess.${stage}`, vars)
}

function withAccess(notice: FolderNotice, folderAccess: FolderAccess): FolderNotice {
  return { ...notice, folderAccess, text: noticeText(folderAccess) }
}

/**
 * The notice a refusal adds to a chat, under `newId`, or changes in it; null when it changes
 * nothing. A chat holds one notice per service, and only a refusal logged after Ask again's reset
 * changes it: the log stream can deliver one macOS logged before the reset after it.
 */
export function noticeAfterRefusal(
  items: readonly ChatItem[],
  { service, loggedAt }: FolderRefusal,
  newId: string
): FolderNotice | null {
  const shown = items.find(
    (item): item is FolderNotice => isFolderNotice(item) && item.folderAccess.service === service
  )
  if (!shown) {
    const folderAccess = { service }
    return { kind: 'notice', id: newId, turnId: null, text: noticeText(folderAccess), folderAccess }
  }
  const { stage, askedAt = 0 } = shown.folderAccess
  if (stage !== 'askedAgain' || (loggedAt !== null && loggedAt < askedAt)) return null
  return withAccess(shown, { service, stage: 'stillRefused' })
}

export function noticeAskedAgain(notice: FolderNotice, askedAt: number): FolderNotice {
  return withAccess(notice, { service: notice.folderAccess.service, stage: 'askedAgain', askedAt })
}

export function folderNoticeIn(items: readonly ChatItem[], id: string): FolderNotice | undefined {
  return items.find((item): item is FolderNotice => item.id === id && isFolderNotice(item))
}
