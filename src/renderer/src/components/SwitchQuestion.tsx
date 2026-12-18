import { t } from '../strings/t'
import { ConfirmDialog } from './ConfirmDialog'

export function SwitchQuestion({
  label,
  onSwitch,
  onClose
}: {
  label: string
  onSwitch: () => void
  onClose: () => void
}): React.JSX.Element {
  return (
    <ConfirmDialog
      title={t('switching.workingTitle')}
      confirmLabel={t('switching.switch')}
      busyLabel={t('switching.switch')}
      onConfirm={async () => onSwitch()}
      onClose={onClose}
    >
      <p>{t('switching.workingQuestion', { label })}</p>
    </ConfirmDialog>
  )
}
