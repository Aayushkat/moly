import { CircleCheck, Laptop } from 'lucide-react'
import type { LidClosed, Settings } from '../../../../shared/types'
import { lidChoices, lidLine, lidRowState } from '../../lid-view'
import { currentPlatform } from '../../platform'
import { run, useMoly } from '../../store'
import { t } from '../../strings/t'
import { useSleepSwitch } from '../../use-sleep-switch'
import { ChoiceMenu } from '../ChoiceMenu'
import { LidGlyph } from '../LidGlyph'
import { Row } from '../SettingRows'
import { WarningGlyph } from '../WarningGlyph'

export function LidRow({ settings }: { settings: Settings }): React.JSX.Element {
  const status = useMoly((store) => store.lidStatus)
  const mac = currentPlatform() === 'mac'
  const sleepSwitch = useSleepSwitch(mac, status.state)
  const off = settings.keepAwake === 'off'
  const { state, allow } = lidRowState(status, settings, sleepSwitch)
  const warns = !off && settings.lidClosed === 'battery'

  const save = (lidClosed: LidClosed): Promise<unknown> => window.moly.updateSettings({ lidClosed })
  // On a Mac a keep-working choice is stored only once Moly may switch sleep: without that it never holds.
  const choose = (lidClosed: LidClosed): void => {
    if (!mac || lidClosed === 'sleep' || sleepSwitch.allowed === true) run(save(lidClosed))
    else run(sleepSwitch.allow().then((allowed) => (allowed ? save(lidClosed) : undefined)))
  }

  return (
    <>
      <div>
        <Row
          icon={<Laptop />}
          name={<span className={off ? 'opacity-45' : undefined}>{t('settings.lid.title')}</span>}
          line={
            <>
              {warns && <WarningGlyph />}
              {lidLine(settings)}
            </>
          }
        >
          <ChoiceMenu
            label={t('settings.lid.title')}
            note={t('settings.lid.menuNote')}
            choices={lidChoices()}
            value={settings.lidClosed}
            disabled={off || sleepSwitch.asking || sleepSwitch.removing}
            onChoose={choose}
          />
        </Row>
        {state && (
          <div
            role="status"
            className="mx-3.5 mb-2.5 flex items-start gap-1.5 rounded-md bg-bg-well px-2.5 py-1.5 text-xs leading-[18px] text-fg-2"
          >
            <span className="mt-0.5">
              <LidGlyph kind={state.kind} />
            </span>
            <span className="min-w-0 flex-1">{state.text}</span>
            {state.kind === 'holding' && (
              <button type="button" className="btn" onClick={() => run(window.moly.putLidBack())}>
                {t('settings.lid.putBack')}
              </button>
            )}
            {allow && (
              <button type="button" className="btn" onClick={() => run(sleepSwitch.allow())}>
                {allow}
              </button>
            )}
          </div>
        )}
      </div>
      {sleepSwitch.allowed === true && (
        <Row
          icon={<CircleCheck className="text-st-done" />}
          name={<span className="font-normal text-fg-2">{t('settings.lid.mac.permission')}</span>}
          line={t('settings.lid.mac.permissionLine')}
        >
          <button
            type="button"
            className="btn"
            disabled={sleepSwitch.removing}
            onClick={() => run(sleepSwitch.remove())}
          >
            {t('settings.lid.mac.remove')}
          </button>
        </Row>
      )}
    </>
  )
}
