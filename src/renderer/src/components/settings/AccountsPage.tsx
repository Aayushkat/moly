import type { AppState } from '../../../../shared/types'
import { run } from '../../store'
import { t } from '../../strings/t'
import { AccountsPanel } from '../AccountsPanel'
import { Page } from '../Page'
import { NumberRow, RowGroup } from '../SettingRows'
import { SwitchingToggle } from '../SwitchingToggle'

function validPct(text: string): number | null {
  const pct = text.trim() === '' ? NaN : Number(text)
  return pct >= 0 && pct <= 100 ? pct : null
}

export function AccountsPage({ state }: { state: AppState }): React.JSX.Element {
  return (
    <Page title={t('settings.accounts')}>
      <AccountsPanel state={state} />
      <RowGroup title={t('settings.switchingRules')}>
        <SwitchingToggle variant="row" field="autoSwitchSameVendor" />
        <NumberRow
          name={t('switching.thresholdLabel')}
          invalid={t('switching.thresholdError')}
          errorId="threshold-error"
          value={state.settings.switching.thresholdPct}
          unit={t('switching.remaining')}
          min={0}
          max={100}
          step="any"
          parse={validPct}
          onValid={(thresholdPct) =>
            run(window.moly.updateSettings({ switching: { thresholdPct } }))
          }
        />
        <SwitchingToggle variant="row" />
      </RowGroup>
    </Page>
  )
}
