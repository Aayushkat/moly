import { useContext, useState } from 'react'
import { folderOf } from '../../../shared/folder-access'
import type { FolderAccess } from '../../../shared/types'
import { run } from '../store'
import { t } from '../strings/t'
import { MediaSession } from './aui/media-session'

// Ask again is offered on a folder's first refusal only: macOS never asks for Full Disk Access, and
// once asked again the notice says what comes next.
export function FolderAccessActions({
  noticeId,
  access
}: {
  noticeId: string
  access: FolderAccess
}): React.JSX.Element | null {
  const sessionId = useContext(MediaSession)
  const [asking, setAsking] = useState(false)
  if (sessionId === null) return null
  const askAgain = (): void => {
    setAsking(true)
    run(
      window.moly.askFolderAccessAgain(sessionId, noticeId).finally(() => setAsking(false)),
      sessionId
    )
  }
  return (
    <>
      <button
        type="button"
        className="link"
        onClick={() => run(window.moly.openFolderAccessSettings(sessionId, noticeId), sessionId)}
      >
        {t('folderAccess.openSettings')}
      </button>
      {access.stage === undefined && folderOf(access.service) !== null && (
        <button type="button" className="link" disabled={asking} onClick={askAgain}>
          {t('folderAccess.askAgain')}
        </button>
      )}
    </>
  )
}
