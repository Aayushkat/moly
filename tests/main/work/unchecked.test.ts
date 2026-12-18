import { describe, expect, it } from 'vitest'
import {
  activeDuring,
  EditCalls,
  MAX_UNCHECKED,
  noteUnchecked,
  trackedPath,
  workActive
} from '../../../src/main/work/unchecked'
import type { SessionWork, WorkItem } from '../../../src/shared/types'

const work = (states: WorkItem['state'][] = []): SessionWork => ({
  chain: 'root',
  unchecked: [],
  items: states.map((state, i) => ({
    id: `W${i + 1}`,
    title: 'X',
    state,
    steps: [],
    fixes: 'none',
    counts: { found: 0, outside: 0, applied: 0, rejected: 0 },
    nudges: 0
  }))
})

describe('unchecked changes', () => {
  it('counts changes only while no item is being built or checked', () => {
    expect(workActive(undefined)).toBe(false)
    expect(workActive(work(['done', 'stuck']))).toBe(false)
    expect(workActive(work(['done', 'building']))).toBe(true)
    expect(workActive(work(['checking']))).toBe(true)
    expect(noteUnchecked(work(), ['a.ts'], true).unchecked).toEqual([])
    const noted = noteUnchecked(work(), ['a.ts', 'b.ts'], false)
    expect(noteUnchecked(noted, ['b.ts', 'c.ts'], false).unchecked).toEqual([
      'a.ts',
      'b.ts',
      'c.ts'
    ])
  })

  it(`keeps the latest ${MAX_UNCHECKED} files`, () => {
    const files = Array.from({ length: MAX_UNCHECKED + 5 }, (_, i) => `f${i}.ts`)
    const noted = noteUnchecked(work(), files, false).unchecked
    expect(noted).toHaveLength(MAX_UNCHECKED)
    expect(noted[0]).toBe('f5.ts')
  })

  it('keeps worktree files and ignores .git, lockfiles and files outside', () => {
    expect(trackedPath('/w/t', '/w/t/src/a.ts')).toBe('src/a.ts')
    expect(trackedPath('/w/t', 'src/a.ts')).toBe('src/a.ts')
    expect(trackedPath('/w/t', '/w/t/.git/HEAD')).toBeNull()
    expect(trackedPath('/w/t', '/w/t/package-lock.json')).toBeNull()
    expect(trackedPath('/w/t', '/w/t/app/yarn.lock')).toBeNull()
    expect(trackedPath('/w/t', '/w/other/a.ts')).toBeNull()
    expect(trackedPath('/w/t', '/w/t')).toBeNull()
  })

  it('takes paths from completed file-edit tool calls only', () => {
    const calls = new EditCalls()
    expect(
      calls.observe({
        sessionUpdate: 'tool_call',
        toolCallId: 'e',
        kind: 'edit',
        status: 'pending'
      })
    ).toEqual([])
    expect(
      calls.observe({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'e',
        locations: [{ path: '/w/t/a.ts' }]
      })
    ).toEqual([])
    expect(
      calls.observe({ sessionUpdate: 'tool_call_update', toolCallId: 'e', status: 'completed' })
    ).toEqual(['/w/t/a.ts'])
    calls.observe({
      sessionUpdate: 'tool_call',
      toolCallId: 'r',
      kind: 'read',
      locations: [{ path: '/w/t/b.ts' }]
    })
    expect(
      calls.observe({ sessionUpdate: 'tool_call_update', toolCallId: 'r', status: 'completed' })
    ).toEqual([])
    calls.observe({
      sessionUpdate: 'tool_call',
      toolCallId: 'f',
      kind: 'edit',
      locations: [{ path: '/w/t/c.ts' }]
    })
    expect(
      calls.observe({ sessionUpdate: 'tool_call_update', toolCallId: 'f', status: 'failed' })
    ).toEqual([])
  })
})

describe('activeDuring', () => {
  const [building, checking, done] = work(['building', 'checking', 'done']).items
  it('counts a turn as checked work when an item was open at its start or end', () => {
    expect(activeDuring([building], [{ ...building, state: 'done' }])).toBe(true)
    expect(activeDuring([done], [checking])).toBe(true)
    expect(activeDuring(undefined, [checking])).toBe(true)
  })

  it('counts an item started or reported on and finished within the turn', () => {
    expect(activeDuring([], [done])).toBe(true)
    expect(activeDuring([done], [{ ...done, counts: { ...done.counts, applied: 1 } }])).toBe(true)
  })

  it('does not count a turn where items only sat done, or a nudge count change', () => {
    expect(activeDuring([done], [done])).toBe(false)
    expect(activeDuring([{ ...done, nudges: 1 }], [done])).toBe(false)
    expect(activeDuring(undefined, [done])).toBe(false)
  })
})
