import type { Session, Task } from '../../../shared/types'
import { AgentLogo } from './AgentLogo'
import { SessionNameField } from './SessionNameField'

// Items of the title row in TitleBar; see .give-way-1 in main.css for the order they shrink in.
export function SessionTitle({
  session,
  task
}: {
  session: Session
  task: Task
}): React.JSX.Element {
  return (
    <>
      {/* The heading clips (main.css), so min-w-min keeps it as wide as the logo while the name's
          track shrinks to nothing. */}
      <h1 className="give-way-2 grid min-w-min grid-cols-[auto_minmax(0,max-content)] items-center gap-1.5">
        <AgentLogo agent={session.agent} />
        <SessionNameField
          session={session}
          editable={!session.archivedAt && !session.supersededBy}
        />
      </h1>
      {/* -ml-3 cancels TitleBar's gap-3, so the dot sits right after the session name. */}
      <span className="give-way-1 -ml-3 min-w-0 truncate text-muted">
        <span className="sep">{'·'}</span>
        <span>{task.title}</span>
      </span>
    </>
  )
}
