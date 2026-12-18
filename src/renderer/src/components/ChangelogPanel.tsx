import { parseChangelog } from '../changelog'
import { formatDay } from '../format'
import { useAbout } from '../hooks'
import { t } from '../strings/t'
import { Page } from './Page'

export function ChangelogPanel(): React.JSX.Element {
  const about = useAbout()
  return (
    <Page title={t('settings.changelog')}>
      {about &&
        parseChangelog(about.changelog).map(({ version, date, lines }) => (
          <section key={version} className="border-t border-line py-4 first:border-t-0 first:pt-1">
            <header className="mb-2.5 flex items-baseline gap-2.5">
              <h2 className="num text-[13px] font-semibold">{version}</h2>
              <time dateTime={date} className="text-xs text-muted">
                {formatDay(date)}
              </time>
            </header>
            <ul className="grid list-disc gap-1 pl-4 text-fg-2 marker:text-faint">
              {lines.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          </section>
        ))}
    </Page>
  )
}
