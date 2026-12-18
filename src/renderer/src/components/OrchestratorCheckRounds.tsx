import { useState } from 'react'
import type { CheckRound } from '../orchestrator-checks'
import { t } from '../strings/t'
import { Disclosure } from './Disclosure'
import { StatusGlyph } from './StatusGlyph'

// Rounds only ever grow for one builder, so a choice keyed by index stays on its round. It survives
// a newer round arriving and the whole block being folded.
export function CheckRounds({
  id,
  title,
  rounds,
  hidden
}: {
  id: string
  title: string
  rounds: CheckRound[]
  hidden: boolean
}): React.JSX.Element {
  const [chosen, setChosen] = useState<ReadonlyMap<number, boolean>>(new Map())
  return (
    <div
      id={id}
      role="group"
      hidden={hidden}
      aria-label={t('orchestrator.task.checks', { title })}
      className="col-span-3 grid pl-[22px]"
    >
      {rounds.map((round, index) => (
        <Disclosure
          key={index}
          label={round.summary}
          expanded={chosen.get(index) ?? index === rounds.length - 1}
          onExpandedChange={(open) => setChosen((now) => new Map(now).set(index, open))}
          buttonClassName="flex min-w-0 items-center gap-1 text-left break-words"
        >
          <ul
            aria-label={t('orchestrator.task.round', { round: index + 1 })}
            className="grid gap-0.5 pl-[18px]"
          >
            {round.lines.map((line, lineIndex) => (
              <li
                key={`${lineIndex}-${line.name}`}
                className="grid grid-cols-[14px_112px_minmax(0,1fr)] items-center gap-x-2"
              >
                <StatusGlyph state={line.glyph} />
                <span className="break-words text-fg-2">{line.name}</span>
                <span className="break-words text-muted">{line.text}</span>
                {line.note && (
                  <span className="col-span-3 break-words text-[11px] text-faint">{line.note}</span>
                )}
                {line.failedTests?.map((name, nameIndex) => (
                  <span
                    key={`${nameIndex}-${name}`}
                    className="col-span-2 col-start-2 flex min-w-0 items-center gap-1 break-words text-[11px] text-muted"
                  >
                    <StatusGlyph state="error" />
                    {name}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </Disclosure>
      ))}
    </div>
  )
}
