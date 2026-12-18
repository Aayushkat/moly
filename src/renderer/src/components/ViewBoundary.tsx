import { Component, type PropsWithChildren, type ReactNode } from 'react'
import { messageOf } from '../../../shared/errors'
import { StatusGlyph } from './StatusGlyph'

type ViewBoundaryProps = PropsWithChildren<{
  title: string
  body: string
  action?: ReactNode
  compact?: boolean
  onCatch?: () => void
}>

// A throw while drawing a view would otherwise unmount the whole window. The card shows the
// error, since the main window's console reaches no log.
export class ViewBoundary extends Component<ViewBoundaryProps, { failure: string | null }> {
  state = { failure: null }

  static getDerivedStateFromError(error: unknown): { failure: string } {
    return { failure: messageOf(error) }
  }

  componentDidCatch(): void {
    this.props.onCatch?.()
  }

  render(): ReactNode {
    const { failure } = this.state
    if (failure === null) return this.props.children
    const { title, body, action, compact } = this.props
    if (compact) {
      return (
        <div
          role="alert"
          aria-label={title}
          title={`${title}\n${failure}`}
          className="flex justify-center pt-12"
        >
          <StatusGlyph state="error" />
        </div>
      )
    }
    return (
      <div role="alert" className="flex flex-1 flex-col items-center gap-3 px-6 pt-12 text-center">
        <b className="flex items-center gap-2 text-[15px] font-semibold">
          <StatusGlyph state="error" />
          {title}
        </b>
        <p className="max-w-md text-[13px] text-muted">{body}</p>
        <code className="max-w-md text-xs text-muted [overflow-wrap:anywhere]">{failure}</code>
        {action}
      </div>
    )
  }
}
