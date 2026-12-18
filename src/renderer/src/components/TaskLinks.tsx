import { useContext, type ReactNode } from 'react'
import { taskSpans } from '../orchestrator-links'
import { t } from '../strings/t'
import { TaskLinkContext } from '../task-links'

export function TaskLink({
  taskId,
  children
}: {
  taskId: string
  children: ReactNode
}): React.JSX.Element {
  const links = useContext(TaskLinkContext)
  const title = links?.tasks.find(({ id }) => id === taskId)?.title
  if (!links || title === undefined) return <>{children}</>
  // A <button> is always an atomic inline box; a span lets a long title wrap with the sentence.
  return (
    <span
      role="button"
      tabIndex={0}
      className="task-link"
      title={t('orchestrator.showTask', { title })}
      onClick={() => links.open(taskId)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        links.open(taskId)
      }}
    >
      {children}
    </span>
  )
}

export function LinkedText({ text }: { text: string }): React.JSX.Element {
  const links = useContext(TaskLinkContext)
  if (!links) return <>{text}</>
  return (
    <>
      {taskSpans(text, links.tasks).map((span, index) =>
        typeof span === 'string' ? (
          span
        ) : (
          <TaskLink key={index} taskId={span.taskId}>
            {span.title}
          </TaskLink>
        )
      )}
    </>
  )
}
