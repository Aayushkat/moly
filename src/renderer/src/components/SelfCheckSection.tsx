import { ChevronDown } from 'lucide-react'
import { grokUncheckedNotice } from '../../../shared/cli-versions'
import { usePopover } from '../hooks'
import { run, useMoly } from '../store'
import { t } from '../strings/t'
import type { StringKey } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

const CHECK_NAME: Record<string, StringKey> = {
  'peer-refused': 'selfcheck.names.peerRefused',
  'list-agents-denied': 'selfcheck.names.listAgentsDenied',
  'config-options': 'selfcheck.names.configOptions',
  'identity-env': 'selfcheck.names.identityEnv',
  'limit-event': 'selfcheck.names.limitEvent',
  'moly-answers-claude': 'selfcheck.names.molyClaude',
  'moly-answers-grok': 'selfcheck.names.molyGrok',
  'moly-answers-codex': 'selfcheck.names.molyCodex'
}

function checkName(id: string): string {
  const key = CHECK_NAME[id]
  return key ? t(key) : id
}

export function SelfCheckSection(): React.JSX.Element {
  const check = useMoly((store) => store.cliCheck)
  const checkError = useMoly((store) => store.cliCheckError)
  const { open, setOpen, ref } = usePopover<HTMLDivElement>()
  const notice =
    check?.state === 'verified'
      ? t('selfcheck.verified')
      : (checkError ?? t('selfcheck.notVerified'))
  const grokNotice = check ? grokUncheckedNotice(check.current) : null

  const running = check?.state === 'running'
  const failed = check?.results.filter(({ ok }) => !ok) ?? []
  const start = (): void =>
    run(window.moly.runSelfCheck().then((result) => setOpen(result.results.some(({ ok }) => !ok))))
  return (
    <div ref={ref} className="relative flex flex-wrap items-center gap-2 text-xs text-muted">
      {grokNotice && (
        <span className="max-w-[260px] truncate px-1.5" title={grokNotice}>
          {grokNotice}
        </span>
      )}
      {running ? (
        <span role="status" className="flex items-center gap-1.5 px-1.5">
          <StatusGlyph state="running" />
          {t('selfcheck.checking')}
        </span>
      ) : failed.length > 0 ? (
        <button
          type="button"
          className="inline-flex h-[26px] items-center gap-1 rounded-md px-1.5 hover:bg-fill hover:text-fg"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {notice}
          <ChevronDown className="lucide size-3.5" />
        </button>
      ) : (
        <span className="flex max-w-[260px] items-center gap-1.5 px-1.5" title={notice}>
          {checkError && <StatusGlyph state="error" />}
          <span className="truncate">{notice}</span>
        </span>
      )}
      <button type="button" className="btn btn-lg btn-ghost" disabled={running} onClick={start}>
        {t('selfcheck.run')}
      </button>
      {open && failed.length > 0 && (
        <div
          role="dialog"
          aria-label={t('selfcheck.failures')}
          className="pop top-full right-0 mt-1 w-[340px] whitespace-normal"
        >
          <h2 className="px-2 pt-1.5 pb-1 text-[11px] font-semibold text-muted">
            {t('selfcheck.failures')}
          </h2>
          <ul className="flex flex-col gap-2 px-2 pb-1.5">
            {failed.map(({ id, detail }) => (
              <li key={id}>
                <div className="text-muted">{checkName(id)}</div>
                <div className="text-fg [overflow-wrap:anywhere]">{detail}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
