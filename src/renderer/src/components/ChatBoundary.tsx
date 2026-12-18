import { Component, type PropsWithChildren, type ReactNode } from 'react'
import { messageOf } from '../../../shared/errors'
import { run, select } from '../store'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

// A throw while drawing a chat would otherwise unmount the whole window. The card shows the
// error, since the main window's console reaches no log.
export class ChatBoundary extends Component<
  PropsWithChildren<{ sessionId: string }>,
  { failure: string | null }
> {
  state = { failure: null }

  static getDerivedStateFromError(error: unknown): { failure: string } {
    return { failure: messageOf(error) }
  }

  componentDidCatch(): void {
    run(window.moly.forgetOpenedChat(this.props.sessionId))
  }

  render(): ReactNode {
    const { failure } = this.state
    if (failure === null) return this.props.children
    return (
      <div role="alert" className="flex flex-1 flex-col items-center gap-3 px-6 pt-12 text-center">
        <b className="flex items-center gap-2 text-[15px] font-semibold">
          <StatusGlyph state="error" />
          {t('chat.failed.title')}
        </b>
        <p className="max-w-md text-[13px] text-muted">{t('chat.failed.body')}</p>
        <code className="max-w-md text-xs text-muted [overflow-wrap:anywhere]">{failure}</code>
        <button type="button" className="btn" onClick={() => select(null)}>
          {t('chat.failed.close')}
        </button>
      </div>
    )
  }
}
