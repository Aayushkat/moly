import type { QuickReplyState } from '../../../shared/types'
import { chooseReply, sendBoardReply } from '../board-answers'
import { t } from '../strings/t'
import {
  AskActions,
  AskBody,
  AskError,
  AskHead,
  OpenChat,
  ReplyField,
  type AskWho
} from './AskParts'

export function QuestionAsk({
  text,
  question,
  who,
  draftKey,
  now
}: {
  text: string
  question: QuickReplyState | null
  who: AskWho
  draftKey: string
  now: Date
}): React.JSX.Element {
  const secret = question?.kind === 'native' && question.secret
  // Several choices are picked together in the chat; one click here would send only one of them.
  const multiple = question?.kind === 'native' && question.multiple
  const choices = secret || multiple ? [] : (question?.replies ?? [])
  return (
    <article className="ask" aria-label={t('needsYou.reply', { agent: who.name })}>
      <AskHead who={who} now={now} />
      <AskBody>
        {text && <p className="max-w-[68ch] whitespace-pre-wrap text-fg-2">{text}</p>}
        {secret && <p className="mt-1.5 text-xs text-muted">{t('needsYou.secret')}</p>}
        {question && choices.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {choices.map((choice, index) => (
              <button
                key={choice.text}
                type="button"
                className="btn"
                title={choice.description}
                onClick={() => void chooseReply(draftKey, who.sessionId, question.id, index)}
              >
                {choice.text}
              </button>
            ))}
          </div>
        )}
      </AskBody>
      <AskActions>
        {!secret && (
          <ReplyField
            draftKey={draftKey}
            label={t('needsYou.reply', { agent: who.name })}
            placeholder={t(
              choices.length ? 'needsYou.replyOwnPlaceholder' : 'needsYou.replyPlaceholder',
              {
                agent: who.name
              }
            )}
            sendLabel={t('needsYou.send')}
            onSend={(reply) => sendBoardReply(draftKey, who.sessionId, reply, null)}
          />
        )}
        <OpenChat sessionId={who.sessionId} />
      </AskActions>
      <AskError sessionId={who.sessionId} draftKey={draftKey} />
    </article>
  )
}
