import { plural, t } from '../strings/t'
import { ConfirmDialog } from './ConfirmDialog'

export function ClearPreviousSessionsDialog({
  taskId,
  count,
  onClose
}: {
  taskId: string
  count: number
  onClose: () => void
}): React.JSX.Element {
  return (
    <ConfirmDialog
      title={t('sidebar.clearPreviousTitle')}
      confirmLabel={t('sidebar.deletePrevious')}
      busyLabel={t('sidebar.deletingPrevious')}
      onConfirm={() => window.moly.clearPreviousSessions(taskId)}
      onClose={onClose}
    >
      <p>{plural('sidebar.clearPreviousConfirm', count)}</p>
    </ConfirmDialog>
  )
}
