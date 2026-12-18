import { Copy } from 'lucide-react'
import { useCopyFeedback } from '../../hooks'
import { t } from '../../strings/t'
import { replyActionClasses } from './copy-reveal'

export function CopyText({ text }: { text: string }): React.JSX.Element {
  const { feedback, copy } = useCopyFeedback()
  return (
    <>
      <button
        type="button"
        className={replyActionClasses(feedback?.status === 'copied')}
        onClick={() => void copy(text)}
      >
        <Copy className="lucide size-3 text-current" aria-hidden="true" />
        {t(feedback?.status === 'copied' ? 'header.copied' : 'chat.copyReply')}
      </button>
      {feedback?.status === 'failed' && <span role="alert">{t('header.copyFailed')}</span>}
    </>
  )
}
