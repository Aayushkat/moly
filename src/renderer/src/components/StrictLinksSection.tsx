import { useState } from 'react'
import { errorMessage } from '../format'
import { t } from '../strings/t'
import { Section } from './Section'

export function StrictLinksSection({ links }: { links: string[] }): React.JSX.Element {
  const [entry, setEntry] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  const save = async (next: string[]): Promise<boolean> => {
    setProblem(null)
    try {
      await window.moly.updateSettings({ strictHomeLinks: next })
      return true
    } catch (error) {
      setProblem(errorMessage(error))
      return false
    }
  }

  const add = async (): Promise<void> => {
    const rel = entry.trim()
    if (rel !== '' && (await save([...links, rel]))) setEntry('')
  }

  return (
    <Section title={t('spaceIsolation.linksTitle')} lead={t('spaceIsolation.linksHelp')}>
      <div className="w-full">
        {links.map((rel) => (
          <div
            key={rel}
            className="flex min-h-10 items-center justify-between gap-3 border-b border-line last:border-b-0"
          >
            <span className="num text-xs">{rel}</span>
            <button
              type="button"
              className="btn btn-ghost"
              aria-label={t('spaceIsolation.linkRemove', { path: rel })}
              onClick={() => void save(links.filter((item) => item !== rel))}
            >
              {t('spaceIsolation.remove')}
            </button>
          </div>
        ))}
      </div>
      <form
        className="flex w-full gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void add()
        }}
      >
        <input
          className="input"
          aria-label={t('spaceIsolation.linkLabel')}
          value={entry}
          onChange={(event) => setEntry(event.currentTarget.value)}
        />
        <button type="submit" className="btn">
          {t('spaceIsolation.linkAdd')}
        </button>
      </form>
      {problem !== null && (
        <p role="alert" className="text-xs leading-[18px] text-st-error">
          {problem}
        </p>
      )}
    </Section>
  )
}
