import {
  FileMinus,
  FilePlus,
  GitFork,
  Lock,
  Pencil,
  RotateCcw,
  Users,
  type LucideIcon
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FileChange, RestorePreview } from '../../../../shared/checkpoint'
import { errorMessage } from '../../format'
import { select } from '../../store'
import { plural, t } from '../../strings/t'
import { ConfirmDialog } from '../ConfirmDialog'
import { noteView } from './rewind-note'
import type { RewindTarget } from './use-reply-rewind'

const SHOWN_FILES = 50
const QUOTE_CHARS = 80

type Preview = { preview: RestorePreview } | { error: string } | null

function usePreview(target: RewindTarget, enabled: boolean): Preview {
  const [result, setResult] = useState<Preview>(null)
  const { taskId, turnId } = target
  useEffect(() => {
    if (!enabled) return
    let current = true
    window.moly.previewRestore(taskId, turnId, 'before').then(
      (preview) => current && setResult({ preview }),
      (failure: unknown) => current && setResult({ error: errorMessage(failure) })
    )
    return () => {
      current = false
      setResult(null)
    }
  }, [taskId, turnId, enabled])
  return result
}

const CHANGE: Record<'edited' | 'created' | 'deleted', LucideIcon> = {
  edited: Pencil,
  created: FileMinus,
  deleted: FilePlus
}

// A change runs from the reply's restore point to the files now: no file at the point means the
// restore removes it; no file now means it comes back.
function changeOf({ before, after }: FileChange): keyof typeof CHANGE {
  return before === null ? 'created' : after === null ? 'deleted' : 'edited'
}

function FileRows({
  label,
  rows
}: {
  label: string
  rows: { path: string; Icon: LucideIcon; how: string; blocks?: boolean }[]
}): React.JSX.Element {
  const shown = rows.slice(0, SHOWN_FILES)
  return (
    <ul aria-label={label} className="max-h-64 overflow-y-auto rounded-md border border-line">
      {shown.map(({ path, Icon, how, blocks }) => (
        <li
          key={path}
          className={`grid min-h-7 grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-2.5 px-2.5 [&+li]:border-t [&+li]:border-line ${blocks ? 'bg-bg-well shadow-[inset_2px_0_0_var(--fg-2)]' : ''}`}
        >
          <Icon className="lucide size-3.5" aria-hidden />
          <span className="num truncate" title={path}>
            {path}
          </span>
          <span className={`text-xs ${blocks ? 'font-medium text-fg' : 'text-muted'}`}>{how}</span>
        </li>
      ))}
      {rows.length > shown.length && (
        <li className="border-t border-line px-2.5 py-1.5 text-xs text-muted">
          {plural('rewind.more', rows.length - shown.length)}
        </li>
      )}
    </ul>
  )
}

function Plan({ preview }: { preview: RestorePreview }): React.JSX.Element {
  if (preview.conflicts.length > 0)
    return (
      <>
        <p className="text-xs text-muted">{t('rewind.blockedBody')}</p>
        <FileRows
          label={t('rewind.blockingFiles')}
          rows={preview.conflicts.map((path) => ({
            path,
            Icon: Lock,
            how: t('rewind.blockedRow'),
            blocks: true
          }))}
        />
        <p className="text-xs text-muted">{t('rewind.blockedHint')}</p>
      </>
    )
  if (preview.files.length === 0) return <p className="text-xs text-muted">{t('rewind.nothing')}</p>
  return (
    <>
      <p className="flex items-center gap-2 text-xs text-fg-2">
        <RotateCcw className="lucide size-3.5" aria-hidden />
        {t('rewind.undoes')}
        {' · '}
        <span className="num">{plural('rewind.files', preview.files.length)}</span>
      </p>
      <FileRows
        label={t('rewind.changingFiles')}
        rows={preview.files.map((change) => {
          const kind = changeOf(change)
          return { path: change.path, Icon: CHANGE[kind], how: t(`rewind.${kind}`) }
        })}
      />
      {preview.chats.length > 0 && (
        <p className="flex items-center gap-1.5 rounded-md border border-dashed border-line-strong px-2.5 py-2 font-medium">
          <Users className="lucide size-3.5" aria-hidden />
          {t('rewind.otherChats', { chats: preview.chats.join(', ') })}
        </p>
      )}
    </>
  )
}

function PreviewBody({ preview }: { preview: Preview }): React.JSX.Element {
  if (!preview) return <p className="text-xs text-muted">{t('rewind.loading')}</p>
  if ('error' in preview)
    return (
      <p role="alert" className="text-st-error">
        {preview.error}
      </p>
    )
  return <Plan preview={preview.preview} />
}

const restorable = (preview: Preview): number | null =>
  preview && 'preview' in preview && preview.preview.conflicts.length === 0
    ? preview.preview.files.length || null
    : null

const conflictCount = (preview: Preview): number =>
  preview && 'preview' in preview ? preview.preview.conflicts.length : 0

function BlockedHint({ count }: { count: number }): React.JSX.Element {
  return (
    <span className="mr-auto flex items-center gap-1.5 text-xs text-muted">
      <Lock className="lucide size-3.5" aria-hidden />
      {plural('rewind.blocks', count)}
    </span>
  )
}

export function RestoreDialog({
  target,
  onClose
}: {
  target: RewindTarget
  onClose: () => void
}): React.JSX.Element {
  const preview = usePreview(target, true)
  const count = restorable(preview)
  const conflicts = conflictCount(preview)
  return (
    <ConfirmDialog
      title={conflicts > 0 ? plural('rewind.blockedTitle', conflicts) : t('rewind.restoreTitle')}
      width="w-[520px]"
      confirmLabel={plural('rewind.restoreCount', count ?? target.rewind.files ?? 0)}
      busyLabel={t('rewind.restoring')}
      icon={<RotateCcw aria-hidden />}
      blocked={count === null}
      aside={conflicts > 0 && <BlockedHint count={conflicts} />}
      onConfirm={() => window.moly.restoreFiles(target.taskId, target.turnId, 'before')}
      onClose={onClose}
    >
      <div className="grid gap-2.5">
        <PreviewBody preview={preview} />
        {count !== null && <p className="text-xs text-muted">{t('rewind.safe')}</p>}
      </div>
    </ConfirmDialog>
  )
}

// Forks first, so the new chat is among the chats a restore tells; a fork whose restore then fails
// stays, and the dialog offers to open it.
export function ForkDialog({
  target,
  text,
  onClose
}: {
  target: RewindTarget
  text?: string
  onClose: () => void
}): React.JSX.Element {
  const [withFiles, setWithFiles] = useState(false)
  const [forked, setForked] = useState<string | null>(null)
  const preview = usePreview(target, withFiles && target.rewind.restore === 'ready')
  const count = restorable(preview)
  const conflicts = conflictCount(preview)
  const restoreOff = target.rewind.restore !== 'ready'
  const line = text?.trim().split('\n')[0] ?? ''
  const quote = line.length > QUOTE_CHARS ? `${line.slice(0, QUOTE_CHARS)}…` : line
  const fork = async (): Promise<void> => {
    if (forked) return select(forked)
    const created = await window.moly.forkSession(target.sessionId, target.turnId)
    if (withFiles)
      try {
        await window.moly.restoreFiles(target.taskId, target.turnId, 'before')
      } catch (failure) {
        setForked(created.id)
        throw new Error(t('rewind.forkedNotRestored', { message: errorMessage(failure) }), {
          cause: failure
        })
      }
    select(created.id)
  }
  return (
    <ConfirmDialog
      title={t('rewind.forkTitle')}
      width="w-[520px]"
      confirmLabel={
        forked
          ? t('rewind.openFork')
          : withFiles
            ? plural('rewind.forkRestoreCta', count ?? 0)
            : t('rewind.forkCta')
      }
      busyLabel={t('rewind.forking')}
      icon={<GitFork aria-hidden />}
      blocked={!forked && withFiles && count === null}
      aside={
        withFiles && conflicts > 0 ? (
          <BlockedHint count={conflicts} />
        ) : (
          <span className="mr-auto min-w-0 self-center truncate text-xs text-muted">
            {t('rewind.newChat', { name: t('rewind.forkName', { name: target.chatName }) })}
          </span>
        )
      }
      onConfirm={fork}
      onClose={onClose}
    >
      <div className="grid gap-2.5">
        <p className="text-xs text-muted">
          {quote ? t('rewind.forkBodyQuote', { quote }) : t('rewind.forkBody')}
        </p>
        <label className="flex items-start gap-2.5 rounded-md border border-line bg-bg-well px-2.5 py-2">
          <span className="grid flex-1">
            <b className="font-medium">{t('rewind.withFiles')}</b>
            <span className="text-xs text-muted">
              {restoreOff && target.rewind.note
                ? noteView(target.rewind.note).text
                : t(withFiles ? 'rewind.withFilesOn' : 'rewind.withFilesOff')}
            </span>
          </span>
          <button
            type="button"
            role="switch"
            className="toggle mt-0.5 shrink-0"
            aria-label={t('rewind.withFiles')}
            aria-checked={withFiles}
            disabled={restoreOff || forked !== null}
            onClick={() => setWithFiles(!withFiles)}
          />
          <span className="w-8 text-right text-[11px] font-semibold text-muted">
            {t(withFiles ? 'rewind.on' : 'rewind.off')}
          </span>
        </label>
        {withFiles && <PreviewBody preview={preview} />}
      </div>
    </ConfirmDialog>
  )
}
