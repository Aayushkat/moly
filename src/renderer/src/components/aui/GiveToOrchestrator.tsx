import { OrchestratorIcon } from '../OrchestratorIcon'
import { useRef, useState } from 'react'
import { run } from '../../store'
import { t } from '../../strings/t'
import { replyActionClasses } from './copy-reveal'

// Gives a reply once: the ref holds clicks that land before React re-renders the button disabled.
export function GiveToOrchestrator({
  sessionId,
  text
}: {
  sessionId: string
  text: string
}): React.JSX.Element {
  const taken = useRef(false)
  const [status, setStatus] = useState<'idle' | 'giving' | 'given'>('idle')
  const give = (): void => {
    if (taken.current) return
    taken.current = true
    setStatus('giving')
    run(
      window.moly.giveReplyToOrchestrator(sessionId, text).then(
        () => setStatus('given'),
        (error: unknown) => {
          taken.current = false
          setStatus('idle')
          throw error
        }
      ),
      sessionId
    )
  }
  return (
    <button
      type="button"
      disabled={status !== 'idle'}
      className={`${replyActionClasses(status === 'given')} disabled:hover:bg-transparent`}
      onClick={give}
    >
      <OrchestratorIcon className="lucide size-3 text-current" aria-hidden="true" />
      {t(status === 'given' ? 'chat.givenToOrchestrator' : 'chat.giveToOrchestrator')}
    </button>
  )
}
