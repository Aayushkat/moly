import {
  Check,
  FolderGit2,
  Info,
  Layers,
  MessageSquare,
  RefreshCw,
  type LucideIcon
} from 'lucide-react'
import { useState } from 'react'
import {
  ADVICE_AGES,
  canBeFreed,
  FREE_KINDS,
  goesToTrash,
  type FreeItem,
  type FreeKind,
  type FreeRequest,
  type FreeTarget,
  type StorageAdvice
} from '../../../shared/storage'
import { sizeLabel } from '../format'
import { run } from '../store'
import { plural, t } from '../strings/t'
import { BoardSection } from './BoardPage'

const ICONS: Record<FreeKind, LucideIcon> = {
  worktrees: FolderGit2,
  packages: Layers,
  chats: MessageSquare,
  checkpoints: RefreshCw
}

function itemTitle({ kind, targets }: FreeItem): string {
  if (kind === 'worktrees') return plural('storage.advice.worktrees', targets.length)
  if (kind === 'packages') return plural('storage.advice.packages', targets.length)
  if (kind === 'chats') return t('storage.advice.chats', { days: ADVICE_AGES.chats })
  return t('storage.advice.checkpoints')
}

const requestsOf = (items: FreeItem[]): FreeRequest[] =>
  items.map(({ kind, targets }) => ({ kind, ids: targets.map(({ id }) => id) }))

const sumBytes = (targets: FreeTarget[]): number =>
  targets.reduce((sum, { bytes }) => sum + bytes, 0)

export function StorageFree({ advice }: { advice: StorageAdvice | null }): React.JSX.Element {
  const [confirming, setConfirming] = useState<FreeKind | 'all' | null>(null)
  const items = advice?.items ?? []
  const total = canBeFreed(advice)
  const busy = advice?.freeing ?? false
  // A kind freed in full keeps its place in the list, struck through.
  const freed: FreeItem[] = FREE_KINDS.flatMap((kind) => {
    const targets = advice?.freed[kind] ?? []
    return targets.length > 0 && !items.some((item) => item.kind === kind)
      ? [{ kind, bytes: sumBytes(targets), targets }]
      : []
  })
  const rows = [...items, ...freed].sort(
    (a, b) => FREE_KINDS.indexOf(a.kind) - FREE_KINDS.indexOf(b.kind)
  )
  const free = (chosen: FreeItem[]): void => {
    setConfirming(null)
    run(window.moly.freeStorage(requestsOf(chosen)))
  }
  const cancel = (): void => setConfirming(null)
  return (
    <BoardSection
      title={t('storage.freeTitle')}
      count={total > 0 ? sizeLabel(total) : undefined}
      action={
        total > 0 &&
        (confirming === 'all' ? (
          <span className="flex items-center gap-1">
            <span className="text-xs text-muted">
              {t('storage.freeAllConfirm', { size: sizeLabel(total) })}
            </span>
            <Confirm
              label={t('storage.freeUp')}
              busy={busy}
              onConfirm={() => free(items)}
              onCancel={cancel}
            />
          </span>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => setConfirming('all')}
          >
            {t('storage.freeUpAll')}
          </button>
        ))
      }
    >
      {rows.length === 0 && (
        <p className="flex h-[30px] items-center text-xs text-muted">
          {!advice || advice.checking ? t('storage.checking') : t('storage.nothingToFree')}
        </p>
      )}
      <ul>
        {rows.map((item) => {
          const done = freed.includes(item)
          const asking = !done && confirming === item.kind
          return (
            <FreeRow
              key={item.kind}
              item={item}
              freed={done}
              note={
                asking
                  ? t(`storage.confirm.${item.kind}`, { size: sizeLabel(item.bytes) })
                  : t(`storage.why.${item.kind}`, { days: ADVICE_AGES.worktrees })
              }
            >
              {done ? (
                <span className="flex items-center gap-1 text-xs text-muted">
                  <Check className="size-3.5" />
                  {t(goesToTrash(item.kind) ? 'storage.inTrash' : 'storage.freed')}
                </span>
              ) : asking ? (
                <Confirm
                  label={t(goesToTrash(item.kind) ? 'storage.move' : 'storage.delete')}
                  busy={busy}
                  onConfirm={() => free([item])}
                  onCancel={cancel}
                />
              ) : (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => setConfirming(item.kind)}
                >
                  {t('storage.freeUp')}
                </button>
              )}
            </FreeRow>
          )
        })}
      </ul>
      {freed.some(({ kind }) => goesToTrash(kind)) && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
          <Info className="size-3.5" />
          {t('storage.trashNote')}
        </p>
      )}
    </BoardSection>
  )
}

// The action track has a fixed width so sizes stay in line while a row asks to confirm; the question
// takes the reason's line.
function FreeRow(props: {
  item: FreeItem
  note: string
  freed: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const Icon = ICONS[props.item.kind]
  return (
    <li
      className={`row -mx-2 grid min-h-[50px] grid-cols-[16px_minmax(0,1fr)_64px_150px] items-center gap-x-2.5 rounded-md px-2 py-1.5 ${props.freed ? 'opacity-55' : ''}`}
    >
      <Icon className="mt-0.5 size-4 self-start text-muted" />
      <span className="min-w-0">
        <span
          className={`block truncate font-medium ${props.freed ? 'line-through decoration-faint' : ''}`}
        >
          {itemTitle(props.item)}
        </span>
        <span className="block truncate text-xs text-muted">{props.note}</span>
      </span>
      <span className="num text-right text-xs">{sizeLabel(props.item.bytes)}</span>
      <span className="flex items-center justify-end gap-1">{props.children}</span>
    </li>
  )
}

function Confirm(props: {
  label: string
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}): React.JSX.Element {
  return (
    <>
      <button
        type="button"
        className="btn btn-primary"
        disabled={props.busy}
        onClick={props.onConfirm}
      >
        {props.label}
      </button>
      <button type="button" className="btn btn-ghost" onClick={props.onCancel}>
        {t('storage.cancel')}
      </button>
    </>
  )
}
