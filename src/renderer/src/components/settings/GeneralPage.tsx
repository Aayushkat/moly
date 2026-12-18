import { Clipboard, FileText, Languages, MonitorCog } from 'lucide-react'
import { KEEP_AWAKE_MODES, type Settings } from '../../../../shared/types'
import { appLanguageChoices, systemFallbackLine } from '../../app-language-view'
import { run, useMoly } from '../../store'
import { t } from '../../strings/t'
import { summaryLanguageChoices } from '../../summary-language-view'
import { ChoiceMenu } from '../ChoiceMenu'
import { Page } from '../Page'
import { Row, RowGroup } from '../SettingRows'
import { AppearancePicker } from './AppearancePicker'
import { LidRow } from './LidRow'

export function GeneralPage({ settings }: { settings: Settings }): React.JSX.Element {
  const systemLocale = useMoly((store) => store.systemLocale)
  const language = useMoly((store) => store.language)
  return (
    <Page title={t('settings.general')}>
      <div className="general-settings">
        <AppearancePicker value={settings.appearance} />
        <RowGroup title={t('settings.languages')}>
          {systemLocale !== null && (
            <Row
              icon={<Languages />}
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
          <Row
            icon={<FileText />}
            name={t('settings.summaryLanguage')}
            line={t('settings.summaryLanguageHelp')}
          >
            <ChoiceMenu
              label={t('settings.summaryLanguage')}
              choices={summaryLanguageChoices(language)}
              value={settings.summaryLanguage}
              onChoose={(summaryLanguage) => run(window.moly.updateSettings({ summaryLanguage }))}
            />
          </Row>
        </RowGroup>
        <RowGroup title={t('settings.behavior')}>
          <Row icon={<MonitorCog />} name={t('settings.keepAwake')} line={t('settings.awakeHelp')}>
            <div className="seg" role="group" aria-label={t('settings.keepAwake')}>
              {KEEP_AWAKE_MODES.map((keepAwake) => (
                <button
                  key={keepAwake}
                  type="button"
                  aria-pressed={settings.keepAwake === keepAwake}
                  onClick={() => run(window.moly.updateSettings({ keepAwake }))}
                >
                  {t(`settings.${keepAwake}`)}
                </button>
              ))}
            </div>
          </Row>
          <LidRow settings={settings} />
          <Row icon={<Clipboard />} name={t('settings.offerClipboardScreenshots')}>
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
      </div>
    </Page>
  )
}
