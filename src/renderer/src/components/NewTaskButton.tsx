import { Plus } from 'lucide-react'
import { openNewTask } from '../store'
import { t } from '../strings/t'

export function NewTaskButton(props: { spaceId?: string }): React.JSX.Element {
  return (
    <button
      type="button"
      className="btn btn-primary btn-lg"
      onClick={() => openNewTask(null, props.spaceId ? { spaceId: props.spaceId } : undefined)}
    >
      <Plus />
      {t('board.newTask')}
    </button>
  )
}
