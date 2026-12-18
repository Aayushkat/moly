import type { ToolCallContent } from '@agentclientprotocol/sdk'

export interface DiffLine {
  kind: 'removed' | 'added'
  text: string
}

export interface FileEdit {
  file: string
  created: boolean
  lines: DiffLine[]
}

// Past this many line pairs the middle of an edit is shown as replaced whole rather than lined up.
const MAX_ALIGNED_PAIRS = 250_000

function aligned(before: string[], after: string[]): DiffLine[] {
  const width = after.length + 1
  const common = new Uint32Array((before.length + 1) * width)
  for (let i = before.length - 1; i >= 0; i--)
    for (let j = after.length - 1; j >= 0; j--)
      common[i * width + j] =
        before[i] === after[j]
          ? common[(i + 1) * width + j + 1] + 1
          : Math.max(common[(i + 1) * width + j], common[i * width + j + 1])
  const lines: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      i++
      j++
    } else if (
      j >= after.length ||
      (i < before.length && common[(i + 1) * width + j] >= common[i * width + j + 1])
    ) {
      lines.push({ kind: 'removed', text: before[i++] })
    } else {
      lines.push({ kind: 'added', text: after[j++] })
    }
  }
  return lines
}

export function changedLines(oldText: string | null | undefined, newText: string): DiffLine[] {
  const before = oldText ? oldText.split('\n') : []
  const after = newText.split('\n')
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = 0
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++
  const removed = before.slice(start, before.length - end)
  const added = after.slice(start, after.length - end)
  if (removed.length * added.length <= MAX_ALIGNED_PAIRS) return aligned(removed, added)
  return [
    ...removed.map((text): DiffLine => ({ kind: 'removed', text })),
    ...added.map((text): DiffLine => ({ kind: 'added', text }))
  ]
}

export function fileEdits(
  content: ToolCallContent[] | null | undefined,
  worktree: string
): FileEdit[] {
  return (content ?? []).flatMap((item) =>
    item.type === 'diff'
      ? [
          {
            file: item.path.startsWith(`${worktree}/`)
              ? item.path.slice(worktree.length + 1)
              : item.path,
            created: item.oldText === null || item.oldText === undefined,
            lines: changedLines(item.oldText, item.newText)
          }
        ]
      : []
  )
}

export function previewEdits(
  edits: FileEdit[],
  limit: number
): { edits: FileEdit[]; hidden: number } {
  const shown: FileEdit[] = []
  let left = limit
  for (const edit of edits) {
    if (left <= 0) break
    shown.push(edit.lines.length <= left ? edit : { ...edit, lines: edit.lines.slice(0, left) })
    left -= edit.lines.length
  }
  const total = edits.reduce((sum, edit) => sum + edit.lines.length, 0)
  const visible = shown.reduce((sum, edit) => sum + edit.lines.length, 0)
  return { edits: shown, hidden: total - visible }
}
