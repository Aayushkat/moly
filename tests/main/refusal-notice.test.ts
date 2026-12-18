import { describe, expect, it } from 'vitest'
import {
  noticeAfterRefusal,
  noticeAskedAgain,
  type FolderNotice,
  type FolderRefusal
} from '../../src/main/folder-access/refusal-notice'
import type { ChatItem, FolderAccess } from '../../src/shared/types'

function notice(id: string, folderAccess?: FolderAccess): ChatItem {
  return { kind: 'notice', id, turnId: null, text: 'notice', folderAccess }
}

const downloads = { service: 'SystemPolicyDownloadsFolder' } as const
function refusal(loggedAt: number | null = null): FolderRefusal {
  return { service: downloads.service, loggedAt }
}

describe('noticeAfterRefusal', () => {
  it('adds a notice naming the folder on its first refusal in a chat', () => {
    const items = [notice('other'), notice('desktop', { service: 'SystemPolicyDesktopFolder' })]
    expect(noticeAfterRefusal(items, refusal(), 'new')).toEqual({
      kind: 'notice',
      id: 'new',
      turnId: null,
      text: 'macOS blocked access to your Downloads folder',
      folderAccess: downloads
    })
  })

  it('names Full Disk Access, which guards no single folder', () => {
    expect(
      noticeAfterRefusal([], { service: 'SystemPolicyAllFiles', loggedAt: null }, 'new')?.text
    ).toBe('macOS blocked Full Disk Access')
  })

  it.each([downloads, { ...downloads, stage: 'stillRefused' } as const])(
    'changes nothing when the chat already shows the folder refused: %j',
    (folderAccess) => {
      expect(noticeAfterRefusal([notice('n', folderAccess)], refusal(), 'new')).toBeNull()
    }
  )

  it('ignores a refusal macOS logged before the reset, which the log stream delivers late', () => {
    const asked = notice('n', { ...downloads, stage: 'askedAgain', askedAt: 1000 })
    expect(noticeAfterRefusal([asked], refusal(999), 'new')).toBeNull()
  })

  it('turns the notice asked again into still refused, pointing to System Settings', () => {
    const asked = notice('n', { ...downloads, stage: 'askedAgain', askedAt: 1000 })
    expect(noticeAfterRefusal([asked], refusal(1000), 'new')).toEqual({
      ...asked,
      text: 'macOS still blocks access to your Downloads folder. Allow it in System Settings › Privacy & Security › Files and Folders.',
      folderAccess: { ...downloads, stage: 'stillRefused' }
    })
  })
})

it('noticeAskedAgain says the next access asks and to click Allow', () => {
  const refused = notice('n', downloads) as FolderNotice
  expect(noticeAskedAgain(refused, 1000)).toEqual({
    ...refused,
    text: 'macOS will ask again the next time the agent opens your Downloads folder. Click Allow.',
    folderAccess: { ...downloads, stage: 'askedAgain', askedAt: 1000 }
  })
})
