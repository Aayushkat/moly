import type { ToolCallContent } from '@agentclientprotocol/sdk'
import { expect, it } from 'vitest'
import { changedLines, fileEdits, previewEdits } from '../../src/renderer/src/edit-diff'

it('keeps only the lines an edit removes and adds, in file order', () => {
  expect(changedLines('a\nb\nc\nd', 'a\nB\nc\nd\ne')).toEqual([
    { kind: 'removed', text: 'b' },
    { kind: 'added', text: 'B' },
    { kind: 'added', text: 'e' }
  ])
  expect(changedLines('same', 'same')).toEqual([])
})

it('shows a new file as added lines', () => {
  expect(changedLines(null, 'one\ntwo')).toEqual([
    { kind: 'added', text: 'one' },
    { kind: 'added', text: 'two' }
  ])
})

it('replaces a block it cannot line up cheaply as a whole', () => {
  const before = Array.from({ length: 800 }, (_, index) => `old ${index}`).join('\n')
  const after = Array.from({ length: 800 }, (_, index) => `new ${index}`).join('\n')
  const lines = changedLines(`top\n${before}\nend`, `top\n${after}\nend`)
  expect(lines).toHaveLength(1600)
  expect(lines[0]).toEqual({ kind: 'removed', text: 'old 0' })
  expect(lines[800]).toEqual({ kind: 'added', text: 'new 0' })
})

it('reads the diffs of a request and names files from the worktree', () => {
  const content: ToolCallContent[] = [
    { type: 'content', content: { type: 'text', text: 'ignored' } },
    { type: 'diff', path: '/wt/src/a.ts', oldText: 'x', newText: 'y' },
    { type: 'diff', path: '/elsewhere/b.ts', newText: 'z' }
  ]
  expect(fileEdits(content, '/wt')).toEqual([
    {
      file: 'src/a.ts',
      created: false,
      lines: [
        { kind: 'removed', text: 'x' },
        { kind: 'added', text: 'y' }
      ]
    },
    { file: '/elsewhere/b.ts', created: true, lines: [{ kind: 'added', text: 'z' }] }
  ])
  expect(fileEdits(undefined, '/wt')).toEqual([])
})

it('caps the preview to a few lines across files and says how many are left', () => {
  const edits = [
    { file: 'a', created: false, lines: Array(4).fill({ kind: 'added', text: 'a' }) },
    { file: 'b', created: false, lines: Array(4).fill({ kind: 'added', text: 'b' }) },
    { file: 'c', created: false, lines: Array(2).fill({ kind: 'added', text: 'c' }) }
  ]
  const preview = previewEdits(edits, 6)
  expect(preview.edits.map(({ file, lines }) => [file, lines.length])).toEqual([
    ['a', 4],
    ['b', 2]
  ])
  expect(preview.hidden).toBe(4)
  expect(previewEdits(edits, 20)).toEqual({ edits, hidden: 0 })
})
