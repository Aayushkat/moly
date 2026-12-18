import { useState } from 'react'
import type {
  PlaceSkillsResult,
  SkillPack,
  SkillsScope,
  SkillUsage,
  TidyKept
} from '../../../../shared/types'
import { errorMessage, sizeLabel, tokensLabel } from '../../format'
import { plural, t, type StringKey } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { useAction, useLoaded } from './hooks'
import { fixedIn, type PlaceChange, type PlaceRow, type PlaceWorld } from './places'
import { RenameCopyDialog } from './RenameCopyDialog'
import { SameNameRow, type NameDecision } from './SameNameRow'
import { TidyKeptSection } from './TidyKeptSection'
import { TidyPackCard, type PackDecision } from './TidyPackCard'
import {
  bySaved,
  enoughHistory,
  offEverywhere,
  sameNames,
  splitKept,
  tidyCards,
  tidyProgress,
  undoChange,
  type PlacedChange,
  type SameName,
  type TidyCard,
  type TidyLane
} from './tidy'

const LANES: TidyLane[] = ['keep', 'trim', 'off']

const SAME_SECTION = 'skills-tidy-same'

type KeptFailure = 'skills.tidyKeptReadFailed' | 'skills.tidyKeepFailed' | 'skills.tidyUnkeepFailed'

// run and useLoaded show an Error's own message, so the reason goes inside the en.ts sentence here.
async function explained<T>(work: Promise<T>, failed: KeptFailure): Promise<T> {
  try {
    return await work
  } catch (cause) {
    throw new Error(t(failed, { error: errorMessage(cause) }), { cause })
  }
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const rest = { ...record }
  delete rest[key]
  return rest
}

export function TidyView({
  world,
  rows,
  usage,
  refresh,
  gone,
  askDelete
}: {
  world: PlaceWorld
  rows: readonly PlaceRow[]
  usage: SkillUsage | null
  refresh: () => Promise<void>
  // Packs deleted from everywhere and not put back.
  gone: ReadonlySet<string>
  askDelete: (pack: SkillPack) => void
}): React.JSX.Element {
  const places = rows.filter(({ scope }) => scope.scope.kind !== 'project')
  const [placeKey, setPlaceKey] = useState<string>(places[0]?.key ?? '')
  const [packs, setPacks] = useState<Record<string, PackDecision>>({})
  const [names, setNames] = useState<Record<string, NameDecision>>({})
  const [renaming, setRenaming] = useState<SameName | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { busy, error, setError, run } = useAction()
  const [keptOpen, setKeptOpen] = useState(false)
  const kept = useLoaded(
    () => explained(window.moly.readTidyKept(), 'skills.tidyKeptReadFailed'),
    [],
    'skills.changeFailed'
  )
  const reading = kept.value === null && kept.error === null
  const row = places.find(({ key }) => key === placeKey) ?? places[0]
  if (!row || !enoughHistory(usage) || reading)
    return (
      <div className="skills-tidy-page">
        <div className="skills-tidy-head">
          <h2 className="skills-tidy-title">{t('skills.tidyUp')}</h2>
        </div>
        {row && !enoughHistory(usage) && (
          <p className="skills-tidy-learning">{t('skills.tidyLearning')}</p>
        )}
      </div>
    )
  const now = new Date()
  const fixed = fixedIn(world, row.scope)
  const at = (id: string): string => `${row.key}|${id}`
  const isDecided = ({ pack }: TidyCard): boolean => packs[at(pack.id)] !== undefined
  const decidedHere = <T,>(record: Record<string, T>): T[] =>
    Object.entries(record)
      .filter(([key]) => key.startsWith(`${row.key}|`))
      .map(([, decision]) => decision)
  const split = splitKept(
    tidyCards(world, row.on, usage, now).filter(({ pack }) => !gone.has(pack.id)),
    kept.value?.[row.key] ?? {},
    now
  )
  const cards = [
    ...split.board.filter((card) => !isDecided(card)),
    ...decidedHere(packs)
      .map(({ card }) => card)
      .filter(({ pack }) => !gone.has(pack.id))
  ].sort(bySaved)
  const same = [
    ...sameNames(world, row.on, usage).filter(({ name }) => !names[at(name)]),
    ...decidedHere(names).map((decision) => decision.same)
  ].sort((a, b) => a.name.localeCompare(b.name))
  const sameIn = new Set(same.map(({ name }) => name))
  const shownError = error ?? kept.error
  const progress = tidyProgress(
    [...cards, ...split.kept],
    (card) => isDecided(card) || split.kept.includes(card)
  )

  // Every change reloads the screen, whether it went through or not.
  async function act<T>(work: () => Promise<T>, failed: StringKey): Promise<T | undefined> {
    return run(async () => {
      try {
        return await work()
      } finally {
        await refresh()
      }
    }, failed)
  }
  async function applyIn(
    place: SkillsScope,
    { names, plugin, on }: PlaceChange
  ): Promise<PlaceSkillsResult> {
    const result = await window.moly.setPlaceSkills(place.scope, names, plugin, on)
    if (result.failed.length > 0)
      throw new Error(result.failed.map(({ path, message }) => `${path}: ${message}`).join('\n'))
    return result
  }
  const apply = (change: PlaceChange): Promise<PlaceSkillsResult | undefined> =>
    act(() => applyIn(row.scope, change), 'skills.changeFailed')
  // Each place switches on its own, so one that fails leaves the others switched. The notes say
  // what a switch did besides, such as giving a space that followed All spaces its own set.
  async function applyEach(changes: readonly PlacedChange[]): Promise<PlacedChange[] | undefined> {
    const outcome = await act(async () => {
      const done: PlacedChange[] = []
      const notes: string[] = []
      const failures: string[] = []
      for (const one of changes) {
        try {
          notes.push(...(await applyIn(one.place, one.change)).notes)
          done.push(one)
        } catch (cause) {
          failures.push(
            t('skills.tidyPlaceFailed', { place: one.place.label, error: errorMessage(cause) })
          )
        }
      }
      return { done, notes, failures }
    }, 'skills.changeFailed')
    if (!outcome) return undefined
    if (outcome.failures.length > 0) setError(outcome.failures.join('\n'))
    if (outcome.notes.length > 0) setNotice(outcome.notes.join('\n'))
    return outcome.done
  }
  async function decide(
    card: TidyCard,
    change: PlaceChange,
    result: string,
    off: boolean
  ): Promise<void> {
    const applied = await apply(change)
    if (!applied) return
    const left = applied.skipped + applied.kept
    if (applied.changed === 0 && left > 0) {
      setNotice(t('skills.tidyNothingChanged', { pack: card.pack.name }))
      return
    }
    setNotice((shown) =>
      shown === t('skills.tidyNothingChanged', { pack: card.pack.name }) ? null : shown
    )
    setPacks((all) => ({
      ...all,
      [at(card.pack.id)]: {
        card,
        changes: [{ place: row.scope, change }],
        off,
        line: { result, left: left > 0 ? plural('skills.tidyLeftOn', left) : null }
      }
    }))
  }
  async function turnOffEverywhere(
    card: TidyCard,
    changes: readonly PlacedChange[]
  ): Promise<void> {
    const done = await applyEach(changes)
    if (!done || done.length === 0) return
    const key = at(card.pack.id)
    setPacks((all) => {
      const changes = [...(all[key]?.changes ?? []), ...done]
      return { ...all, [key]: { card, changes, off: true, line: null } }
    })
  }
  // A place that could not be switched back stays in the decision, so Undo can be tried again.
  async function undoPack(card: TidyCard): Promise<void> {
    const key = at(card.pack.id)
    const decision = packs[key]
    if (!decision) return
    const undone = await applyEach(
      decision.changes.map(({ place, change }) => ({ place, change: undoChange(change) }))
    )
    if (!undone) return
    const left = decision.changes.filter(({ place }) => !undone.some((one) => one.place === place))
    setPacks((all) =>
      left.length === 0 ? without(all, key) : { ...all, [key]: { ...decision, changes: left } }
    )
  }
  async function saveKept(work: () => Promise<TidyKept>, failed: KeptFailure): Promise<boolean> {
    const next = await run(() => explained(work(), failed), 'skills.changeFailed')
    if (next) kept.set(next)
    return next !== undefined
  }
  // The kept pack's Undo is only in the Kept section, so it opens.
  async function keep({ pack }: TidyCard): Promise<void> {
    const names = pack.skills.map(({ name }) => name)
    const saved = await saveKept(
      () => window.moly.keepTidyPack(row.key, pack.id, names),
      'skills.tidyKeepFailed'
    )
    if (saved) setKeptOpen(true)
  }
  const unkeep = ({ pack }: TidyCard): Promise<boolean> =>
    saveKept(() => window.moly.forgetTidyPack(row.key, pack.id), 'skills.tidyUnkeepFailed')
  async function decideName(decision: NameDecision): Promise<void> {
    let decided = decision
    if (decision.kind === 'kept') {
      const applied = await apply(decision.change)
      if (!applied) return
      const left = applied.skipped + applied.kept
      if (applied.changed === 0 && left > 0) {
        setNotice(t('skills.tidyNothingChanged', { pack: decision.same.name }))
        return
      }
      decided = { ...decision, left }
    }
    setNames((all) => ({ ...all, [at(decision.same.name)]: decided }))
  }
  async function undoName(decision: NameDecision): Promise<void> {
    if (decision.kind === 'kept' && !(await apply(undoChange(decision.change)))) return
    if (decision.kind === 'renamed') {
      const { path, name, folder } = decision.previous
      const undone = await act(async () => {
        await window.moly.undoSkillRename(path, { name, folder })
        return true
      }, 'skills.renameFailed')
      if (!undone) return
    }
    setNames((all) => without(all, at(decision.same.name)))
  }
  async function free(pack: SkillPack): Promise<void> {
    const freed = await act(
      () => window.moly.freeOldPluginVersions(pack.source),
      'skills.tidyFreeFailed'
    )
    if (freed === undefined) return
    setNotice(
      freed > 0
        ? t('skills.tidyFreed', { pack: pack.name, size: sizeLabel(pack.oldVersionsSize) })
        : t('skills.tidyFreedNone', { pack: pack.name })
    )
  }

  return (
    <div className="skills-tidy-page">
      <div className="skills-tidy-head">
        <div>
          <h2 className="skills-tidy-title">
            {t('skills.tidyUp')}{' '}
            <select
              className="input"
              aria-label={t('skills.tidyPlace')}
              value={row.key}
              onChange={(event) => setPlaceKey(event.target.value)}
            >
              {places.map((place) => (
                <option key={place.key} value={place.key}>
                  {place.scope.label}
                </option>
              ))}
            </select>
          </h2>
          <p className="skills-overview-lede">
            {plural('skills.tidyIntro', cards.length + split.kept.length)}
          </p>
        </div>
        <div className="skills-tidy-progress" role="status">
          <span className="skills-tidy-count">
            {t('skills.tidyDecided', { decided: progress.decided, count: progress.count })}
          </span>
          <span className="skills-tidy-bar" aria-hidden="true">
            <span style={{ transform: `scaleX(${progress.share})` }} />
          </span>
          <span className="skills-muted">
            {t('skills.tidyTokensNow', { tokens: tokensLabel(row.tokens) })}
          </span>
        </div>
      </div>
      {shownError && <ErrorBanner message={shownError} />}
      {notice && (
        <p role="status" className="skills-note">
          {notice}
        </p>
      )}
      <div className="skills-tidy-lanes">
        {LANES.map((lane) => {
          const inLane = cards.filter((card) => card.lane === lane)
          return (
            <section
              key={lane}
              className={`skills-tidy-lane is-${lane}`}
              aria-label={t(`skills.tidyLane.${lane}`)}
            >
              <header>
                <h2>{t(`skills.tidyLane.${lane}`)}</h2>
                <span className="num skills-muted">{inLane.length}</span>
              </header>
              <p className="skills-muted">{t(`skills.tidyLaneHint.${lane}`)}</p>
              {inLane.map((card) => {
                const spaces = offEverywhere(row, rows, card.pack)
                return (
                  <TidyPackCard
                    key={card.pack.id}
                    card={card}
                    decision={packs[at(card.pack.id)]}
                    row={row}
                    fixed={fixed}
                    everywhere={
                      spaces && {
                        spaces: spaces.length,
                        turnOff: () => void turnOffEverywhere(card, spaces)
                      }
                    }
                    twice={card.pack.skills.filter((skill) => sameIn.has(skill.name)).length}
                    busy={busy}
                    decide={(change, result, off) => void decide(card, change, result, off)}
                    keep={() => void keep(card)}
                    undo={() => void undoPack(card)}
                    free={() => void free(card.pack)}
                    showSame={() => document.getElementById(SAME_SECTION)?.scrollIntoView()}
                    askDelete={() => askDelete(card.pack)}
                  />
                )
              })}
            </section>
          )
        })}
      </div>
      {split.kept.length > 0 && (
        <TidyKeptSection
          cards={split.kept}
          open={keptOpen}
          setOpen={setKeptOpen}
          busy={busy}
          unkeep={(card) => void unkeep(card)}
        />
      )}
      {same.length > 0 && (
        <section
          id={SAME_SECTION}
          className="skills-tidy-same"
          aria-label={t('skills.tidySameTitle')}
        >
          <header>
            <h3>{t('skills.tidySameTitle')}</h3>
            <p className="skills-muted">{t('skills.tidySameIntro')}</p>
          </header>
          {same.map((one) => (
            <SameNameRow
              key={one.name}
              same={one}
              decision={names[at(one.name)]}
              world={world}
              fixed={fixed}
              busy={busy}
              decide={(decision) => void decideName(decision)}
              undo={(decision) => void undoName(decision)}
              rename={() => setRenaming(one)}
            />
          ))}
        </section>
      )}
      {renaming && (
        <RenameCopyDialog
          same={renaming}
          close={() => setRenaming(null)}
          renamed={async (copy, to, previous) => {
            setRenaming(null)
            setNames((all) => ({
              ...all,
              [at(renaming.name)]: {
                same: renaming,
                kind: 'renamed',
                pack: copy.pack.name,
                to,
                previous
              }
            }))
            await refresh()
          }}
        />
      )}
    </div>
  )
}
