import type { PropsWithChildren } from 'react'
import { run, select } from '../store'
import { t } from '../strings/t'
import { ViewBoundary } from './ViewBoundary'

export function ChatBoundary({
  sessionId,
  children
}: PropsWithChildren<{ sessionId: string }>): React.JSX.Element {
  return (
    <ViewBoundary
      title={t('chat.failed.title')}
      body={t('chat.failed.body')}
      onCatch={() => run(window.moly.forgetOpenedChat(sessionId))}
      action={
        <button type="button" className="btn" onClick={() => select(null)}>
          {t('chat.failed.close')}
        </button>
      }
    >
      {children}
    </ViewBoundary>
  )
}
