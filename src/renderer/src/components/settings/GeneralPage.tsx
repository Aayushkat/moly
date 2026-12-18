import type { Settings } from '../../../../shared/types'
import { appLanguageChoices, systemFallbackLine } from '../../app-language-view'
import { run, useMoly } from '../../store'
import { t } from '../../strings/t'
import { summaryLanguageChoices } from '../../summary-language-view'
import { ChoiceMenu } from '../ChoiceMenu'
import { Page } from '../Page'
import { Row, RowGroup } from '../SettingRows'
import { LidRow } from './LidRow'

type SegmentOption = Settings['appearance'] | Settings['keepAwake']

function Segmented<T extends SegmentOption>({
  label,
  value,
  options,
  onSelect
}: {
  label: string
  value: T
  options: readonly T[]
  onSelect: (value: T) => void
}): React.JSX.Element {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onSelect(option)}
        >
          {t(`settings.${option}`)}
        </button>
      ))}
    </div>
  )
}

export function GeneralPage({ settings }: { settings: Settings }): React.JSX.Element {
  const systemLocale = useMoly((store) => store.systemLocale)
  const language = useMoly((store) => store.language)
  return (
    <Page title={t('settings.general')}>
      <RowGroup>
        <Row name={t('settings.appearance')}>
          <Segmented
            label={t('settings.appearance')}
            value={settings.appearance}
            options={['light', 'dark', 'system']}
            onSelect={(appearance) => run(window.moly.updateSettings({ appearance }))}
          />
        </Row>
        {systemLocale !== null && (
          <Row
            name={t('settings.language')}
            line={settings.language === 'system' ? systemFallbackLine(systemLocale) : null}
          >
            <ChoiceMenu
              label={t('settings.language')}
              choices={appLanguageChoices(systemLocale)}
              value={settings.language}
              onChoose={(language) => run(window.moly.updateSettings({ language }))}
            />
          </Row>
        )}
        <Row name={t('settings.summaryLanguage')} line={t('settings.summaryLanguageHelp')}>
          <ChoiceMenu
            label={t('settings.summaryLanguage')}
            choices={summaryLanguageChoices(language)}
            value={settings.summaryLanguage}
            onChoose={(summaryLanguage) => run(window.moly.updateSettings({ summaryLanguage }))}
          />
        </Row>
        <Row name={t('settings.keepAwake')} line={t('settings.awakeHelp')}>
          <Segmented
            label={t('settings.keepAwake')}
            value={settings.keepAwake}
            options={['on', 'agent', 'off']}
            onSelect={(keepAwake) => run(window.moly.updateSettings({ keepAwake }))}
          />
        </Row>
        <LidRow settings={settings} />
        <Row name={t('settings.offerClipboardScreenshots')}>
          <button
            type="button"
            role="switch"
            aria-checked={settings.offerClipboardScreenshots}
            aria-label={t('settings.offerClipboardScreenshots')}
            className="toggle"
            onClick={() =>
              run(
                window.moly.updateSettings({
                  offerClipboardScreenshots: !settings.offerClipboardScreenshots
                })
              )
            }
          />
        </Row>
      </RowGroup>
    </Page>
  )
}
