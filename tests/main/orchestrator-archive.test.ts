import {
  appendFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Orchestrators } from '../../src/main/orchestrator/orchestrators'
import { stamped } from '../../src/main/written-by'
import { foldIntoArchive } from '../../src/shared/orchestrator/archive'
import { newOrchestrator, type OrchestratorEvent } from '../../src/shared/orchestrator/state'
import { dayOf } from '../../src/shared/day'

const at = '2026-11-16T09:00:00.000Z'
const goal: OrchestratorEvent = {
  type: 'goal-added',
  at,
  goal: { id: 'g1', text: 'Run state store', source: { kind: 'words' }, urgent: false }
}
const toggle = (urgent: boolean): OrchestratorEvent => ({
  type: 'goal-urgency-set',
  at,
  goalId: 'g1',
  urgent
})

let dir: string
let reported: string[]

function open(): Orchestrators {
  const orchestrators = new Orchestrators({
    agentsOf: () => [],
    dir,
    linearConnected: () => true,
    report: (message) => reported.push(message),
    changed: () => undefined
  })
  orchestrators.reconcile(['p1'])
  return orchestrators
}

function fill(orchestrators: Orchestrators, count: number): void {
  orchestrators.dispatch('p1', goal)
  for (let i = 1; i < count; i++) orchestrators.dispatch('p1', toggle(i % 2 === 1))
}

beforeEach(() => {
  reported = []
  dir = join(mkdtempSync(join(tmpdir(), 'molylab-archive-')), 'orchestrators')
})

afterEach(() => {
  rmSync(join(dir, '..'), { recursive: true, force: true })
})

it('keeps the last 1000 events and archives the ones that fall off, with a summary per day', async () => {
  const orchestrators = open()
  fill(orchestrators, 1003)
  await orchestrators.flush()
  const state = orchestrators.get('p1')
  expect(state.log).toHaveLength(1000)
  expect(state.archive.days).toEqual([
    { day: dayOf(new Date(at)), events: 3, messages: 0, merged: 0, stuck: 0 }
  ])
  const archive = readFileSync(join(dir, 'p1.archive.jsonl'), 'utf8')
  expect(Buffer.byteLength(archive)).toBe(state.archive.bytes)
  const archived = await orchestrators.archivedDay('p1', dayOf(new Date(at)))
  expect(archived.map((event) => event.type)).toEqual([
    'goal-added',
    'goal-urgency-set',
    'goal-urgency-set'
  ])
  expect(await orchestrators.archivedDay('p1', '2020-01-01')).toEqual([])
})

it('overwrites what an interrupted append left past the saved state', async () => {
  const first = open()
  fill(first, 1002)
  await first.flush()
  appendFileSync(join(dir, 'p1.archive.jsonl'), '{"type":"goal-urg')
  const second = open()
  second.dispatch('p1', toggle(true))
  await second.flush()
  const archived = await second.archivedDay('p1', dayOf(new Date(at)))
  expect(archived).toHaveLength(3)
  expect(readFileSync(join(dir, 'p1.archive.jsonl'), 'utf8').split('\n')).toHaveLength(4)
})

it('loads a file saved before the archive existed with an empty one', () => {
  mkdirSync(dir, { recursive: true })
  const old: Record<string, unknown> = { ...stamped(newOrchestrator('p1', [])) }
  delete old['archive']
  writeFileSync(join(dir, 'p1.json'), JSON.stringify(old))
  expect(open().get('p1').archive).toEqual({ bytes: 0, days: [] })
})

it('counts messages, merged and stuck tasks of each day', () => {
  const events: OrchestratorEvent[] = [
    { type: 'task-stuck', kind: 'other', at, taskId: 't1' },
    { type: 'task-found-merged', at, taskId: 't2' },
    { type: 'task-step-reached', at, taskId: 't3', step: 'merged' },
    { type: 'task-step-reached', at, taskId: 't3', step: 'ready' },
    { type: 'question-answered', at, questionId: 'q', answer: 'a', by: 'author' }
  ]
  expect(foldIntoArchive({ bytes: 0, days: [] }, events).days).toEqual([
    { day: dayOf(new Date(at)), events: 5, messages: 1, merged: 2, stuck: 1 }
  ])
})

it('starts a replacement board after the archive already on disk instead of overwriting it', async () => {
  const first = open()
  fill(first, 1002)
  await first.flush()
  const before = readFileSync(join(dir, 'p1.archive.jsonl'), 'utf8')
  writeFileSync(join(dir, 'p1.json'), '{')
  const second = open()
  fill(second, 1002)
  await second.flush()
  expect(reported).toHaveLength(1)
  expect(readFileSync(join(dir, 'p1.archive.jsonl'), 'utf8').startsWith(before)).toBe(true)
})

it('restores a set-aside board onto the archive the fresh board already wrote to', async () => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'p1.json'), '{')
  const orchestrators = open()
  for (let i = 0; i < 1001; i++)
    orchestrators.dispatch('p1', { type: 'session-opened', at, sessionId: 's1' })
  await orchestrators.flush()
  const archivePath = join(dir, 'p1.archive.jsonl')
  const archived = readFileSync(archivePath, 'utf8')
  const aside = String(readdirSync(dir).find((name) => name.includes('.corrupt-')))
  const board = newOrchestrator('p1', [])
  writeFileSync(
    join(dir, aside),
    JSON.stringify({
      ...stamped(board),
      archive: {
        bytes: 0,
        days: [{ day: '2026-11-01', events: 2, messages: 0, merged: 1, stuck: 0 }]
      },
      backlog: [{ id: 'b1', title: 'Old', details: '', ready: true }],
      log: Array.from({ length: 1000 }, () => toggle(true))
    })
  )
  await orchestrators.restore('p1')
  const state = orchestrators.get('p1')
  expect(state.archive.days.map(({ day, events }) => [day, events])).toEqual([
    ['2026-11-01', 2],
    [dayOf(new Date(at)), 2]
  ])
  const text = readFileSync(archivePath, 'utf8')
  expect(text.startsWith(archived)).toBe(true)
  expect(Buffer.byteLength(text)).toBe(state.archive.bytes)
})
