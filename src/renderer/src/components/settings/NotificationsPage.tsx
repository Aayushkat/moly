import { NOTIFICATION_KINDS, type Settings } from '../../../../shared/types'
import { run } from '../../store'
import { t } from '../../strings/t'
import { Page } from '../Page'
import { Row, RowGroup } from '../SettingRows'

export function NotificationsPage({ settings }: { settings: Settings }): React.JSX.Element {
  return (
    <Page title={t('settings.notifications')}>
      <RowGroup>
        {NOTIFICATION_KINDS.map((key) => {
          const label = t(`settings.${key}`)
          return (
            <Row key={key} name={label}>
              <button
                type="button"
                role="switch"
                aria-checked={settings.notifications[key]}
                aria-label={label}
                className="toggle"
                onClick={() =>
                  run(
                    window.moly.updateSettings({
                      notifications: { [key]: !settings.notifications[key] }
                    })
                  )
                }
              />
            </Row>
          )
        })}
      </RowGroup>
    </Page>
  )
}
