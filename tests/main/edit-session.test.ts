import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { DirectEdits, HMR_WAIT_MS } from '../../src/main/frontend/edit-session'
import type { PinRecord } from '../../src/main/frontend/pins'
import type { PageElement } from '../../src/main/preview/picker/page-events'
import type { Picker, PickerCommand } from '../../src/main/preview/picker/picker'
import { writeAtomicInWorktree } from '../../src/main/worktree-fs'
import type { EditState, StyleEdit } from '../../src/shared/direct-edit'
import type { Shared, SourceView } from '../../src/shared/frontend-mode'
import type { MolyEvent, PromptReceipt } from '../../src/shared/types'
import { plural, t } from '../../src/renderer/src/strings/t'

vi.mock('../../src/main/worktree-fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/worktree-fs')>()
  return { ...actual, writeAtomicInWorktree: vi.fn(actual.writeAtomicInWorktree) }
})

const APP = `export function App() {
  return (
    <main>
      <p data-testid="lead" className="text-sm text-slate-600">
        Pick a plan
      </p>
    </main>
  )
}
`
const FILE = 'src/App.tsx'
const SOURCE: SourceView = { file: FILE, line: 4, via: 'react', verified: true }
const BUSY = t('writes.busy', { label: 'Main' })
const RECEIPT: PromptReceipt = {}

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.useRealTimers()
  vi.clearAllMocks()
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

function pin(source: SourceView, shared: Shared = null): PinRecord {
  const element = {
    tag: 'p',
    id: null,
    classes: ['text-sm', 'text-slate-600'],
    text: 'Pick a plan',
    box: { x: 0, y: 0, width: 100, height: 20 },
    styles: {
      color: 'rgb(71, 85, 105)',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      fontSize: '14px',
      fontFamily: 'system-ui',
      display: 'block',
      position: 'static'
    },
    selector: 'p[data-testid="lead"]',
    components: ['App']
  }
  const raw: PageElement = {
    ...element,
    targetId: 'g1:1',
    hints: { react: null, svelte: null, vue: null }
  }
  return {
    view: {
      id: 'pin-1',
      n: 1,
      target: {
        kind: 'element',
        elements: [{ element, located: { source, note: null, shared, producerCount: 1 } }]
      },
      onPage: true,
      crop: false,
      drawings: 0
    },
    raw: [raw],
    locations: [source],
    generation: 'g1',
    crop: null,
    revision: 0
  }
}

interface Setup {
  edits: DirectEdits
  records: PinRecord[]
  worktree: string
  sent: PickerCommand[]
  state: { generation: string; busy: boolean }
  sendText: Mock<(taskId: string, text: string) => Promise<PromptReceipt>>
  writes: Mock<(taskId: string, editId: string) => void>
  lastEdit: () => EditState | null | undefined
  read: () => Promise<string>
  fontSize: (name: string) => Promise<StyleEdit>
}

async function setup(record: PinRecord = pin(SOURCE)): Promise<Setup> {
  const worktree = await realpath(await mkdtemp(join(tmpdir(), 'moly-edit-')))
  cleanups.push(() => rm(worktree, { recursive: true, force: true }))
  const files: Record<string, string> = {
    'package.json': '{}',
    [FILE]: APP,
    'src/styles.css': '@import "tailwindcss";',
    'node_modules/tailwindcss/package.json': '{"version":"4.1.0","style":"index.css"}',
    'node_modules/tailwindcss/index.css':
      '@theme { --text-sm: 0.875rem; --text-base: 1rem; --color-slate-600: #475569; --spacing: 0.25rem; }'
  }
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(worktree, path)), { recursive: true })
    await writeFile(join(worktree, path), text)
  }
  await chmod(join(worktree, FILE), 0o644)
  const sent: PickerCommand[] = []
  const events: MolyEvent[] = []
  const state = { generation: 'g1', busy: false }
  const reply = (command: PickerCommand): unknown => {
    sent.push(command)
    switch (command.type) {
      case 'cssEntries':
        return { devIds: [join(worktree, 'src/styles.css')], links: [] }
      case 'rootVariables':
        return { variables: [] }
      case 'inlineStyle':
        return { properties: [] }
      case 'patch':
        return { patched: 1 }
      default:
        return { ok: true }
    }
  }
  const sendText = vi.fn<(taskId: string, text: string) => Promise<PromptReceipt>>(
    async () => RECEIPT
  )
  const records = [record]
  const edits = new DirectEdits({
    pins: { records: () => records },
    picker: {
      generation: () => state.generation,
      send: (async (_taskId: string, command: PickerCommand) => reply(command)) as Picker['send']
    },
    sessions: {
      withTaskWrite: async <T>(_taskId: string, fn: () => Promise<T>): Promise<T> => {
        if (state.busy) throw new Error(BUSY)
        return fn()
      }
    },
    batches: { sendText },
    emit: (event) => events.push(event),
    worktreeOf: () => worktree
  })
  const writes = vi.fn<(taskId: string, editId: string) => void>()
  edits.onWrite(writes)
  const lastEdit = (): EditState | null | undefined =>
    events.findLast(
      (event): event is Extract<MolyEvent, { type: 'frontend-edit' }> =>
        event.type === 'frontend-edit'
    )?.edit
  const read = (): Promise<string> => readFile(join(worktree, FILE), 'utf8')
  const fontSize = async (name: string): Promise<StyleEdit> => {
    const inspector = await edits.inspect('t1', 'pin-1')
    const token = inspector.tokens.fontSize.find((token) => token.name === name)
    if (!token) throw new Error(`Missing font size ${name}`)
    return { property: 'fontSize', token }
  }
  return { edits, records, worktree, sent, state, sendText, writes, lastEdit, read, fontSize }
}

describe('edit-session', () => {
  it('preview sends one patch command with cssPatchFor, the editId and the expected classes; cancel sends unpatch; a pin whose source is unverified → inspect rejects with the message', async () => {
    const { edits, sent, fontSize } = await setup()
    const inspector = await edits.inspect('t1', 'pin-1')
    expect(inspector.current).toMatchObject({ fontSize: 'sm', color: 'slate-600' })
    expect(inspector.tokens.fontSize.map(({ name }) => name)).toEqual(['sm', 'base'])
    expect(inspector.tokens.radius).toEqual([])
    const preview = await edits.preview('t1', 'pin-1', await fontSize('base'))
    expect(preview.plan?.ok).toBe(true)
    expect(sent.filter(({ type }) => type === 'patch')).toEqual([
      {
        type: 'patch',
        editId: preview.id,
        targetId: 'g1:1',
        css: { 'font-size': '1rem' },
        text: null,
        expect: { classIncludes: ['text-base'], text: null }
      }
    ])
    await edits.cancel('t1')
    expect(sent.at(-1)).toEqual({ type: 'unpatch', editId: preview.id })

    const unverified = await setup(pin({ ...SOURCE, verified: false }))
    await expect(unverified.edits.inspect('t1', 'pin-1')).rejects.toThrow(
      t('directEdit.unavailable')
    )
  })

  it('a removed pin drops its cached context: inspect rejects, and the pin back reads its theme again', async () => {
    const { edits, sent, records } = await setup()
    await edits.inspect('t1', 'pin-1')
    const [record] = records.splice(0)
    await expect(edits.inspect('t1', 'pin-1')).rejects.toThrow(t('directEdit.unavailable'))
    records.push(record)
    await edits.inspect('t1', 'pin-1')
    expect(sent.filter(({ type }) => type === 'cssEntries')).toHaveLength(2)
  })

  it('a pins change drops the cached context of a pin that is gone without inspecting it again', async () => {
    const { edits, sent, records } = await setup()
    await edits.inspect('t1', 'pin-1')
    const [record] = records.splice(0)
    await edits.onPinsChanged('t1')
    records.push(record)
    await edits.inspect('t1', 'pin-1')
    expect(sent.filter(({ type }) => type === 'cssEntries')).toHaveLength(2)
  })

  it('the published and returned plan carries the summary, not the rewritten source', async () => {
    const { edits, lastEdit, fontSize } = await setup()
    const preview = await edits.preview('t1', 'pin-1', await fontSize('base'))
    const summary = {
      ok: true,
      summary: plural('directEdit.summary', 1),
      producerCount: 1
    }
    expect(preview.plan).toEqual(summary)
    expect(lastEdit()?.plan).toEqual(summary)
  })

  it('apply with unchanged bytes writes and calls onWrite; changed bytes or a changed mode → the stale message, writeAtomicInWorktree not called', async () => {
    const { edits, worktree, writes, read, fontSize } = await setup()
    const preview = await edits.preview('t1', 'pin-1', await fontSize('base'))
    await edits.apply('t1')
    expect(await read()).toBe(APP.replace('text-sm text-slate-600', 'text-base text-slate-600'))
    expect(writes).toHaveBeenCalledWith('t1', preview.id)
    expect((await edits.inspect('t1', 'pin-1')).current.fontSize).toBe('base')
    expect((await edits.preview('t1', 'pin-1', await fontSize('sm'))).plan?.ok).toBe(true)
    await edits.undo('t1')
    expect((await edits.inspect('t1', 'pin-1')).current.fontSize).toBe('sm')

    const stale = t('directEdit.stale', { file: FILE })
    for (const change of [
      () => writeFile(join(worktree, FILE), `${APP}\n`),
      () => chmod(join(worktree, FILE), 0o755)
    ]) {
      await writeFile(join(worktree, FILE), APP)
      await chmod(join(worktree, FILE), 0o644)
      vi.mocked(writeAtomicInWorktree).mockClear()
      await edits.preview('t1', 'pin-1', await fontSize('base'))
      await change()
      const before = await read()
      await expect(edits.apply('t1')).rejects.toThrow(stale)
      expect(writeAtomicInWorktree).not.toHaveBeenCalled()
      expect(await read()).toBe(before)
    }
  })

  it('apply and undo reject with the withTaskWrite message while an agent works', async () => {
    const { edits, state, read, fontSize } = await setup()
    await edits.preview('t1', 'pin-1', await fontSize('base'))
    state.busy = true
    await expect(edits.apply('t1')).rejects.toThrow(BUSY)
    expect(await read()).toBe(APP)
    state.busy = false
    await edits.preview('t1', 'pin-1', await fontSize('base'))
    await edits.apply('t1')
    const written = await read()
    state.busy = true
    await expect(edits.undo('t1')).rejects.toThrow(BUSY)
    expect(await read()).toBe(written)
  })

  it('no patched event within 5 s → unpatch and the HMR notice (fake timers); a patched event with an old generation or another editId → ignored', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { edits, sent, lastEdit, fontSize } = await setup()
    const preview = await edits.preview('t1', 'pin-1', await fontSize('base'))
    await edits.apply('t1')
    edits.onPatched('t1', 'another', 'g1')
    edits.onPatched('t1', preview.id, 'g0')
    expect(sent.some(({ type }) => type === 'unpatch')).toBe(false)
    await vi.advanceTimersByTimeAsync(HMR_WAIT_MS)
    expect(sent.at(-1)).toEqual({ type: 'unpatch', editId: preview.id })
    expect(lastEdit()?.notice).toBe(t('directEdit.noHotReload'))

    await edits.undo('t1')
    const next = await edits.preview('t1', 'pin-1', await fontSize('base'))
    await edits.apply('t1')
    edits.onPatched('t1', next.id, 'g1')
    expect(sent.at(-1)).toEqual({ type: 'unpatch', editId: next.id })
    await vi.advanceTimersByTimeAsync(HMR_WAIT_MS)
    expect(lastEdit()).toMatchObject({ applied: { file: FILE }, notice: null })
  })

  it('undo restores the previous bytes and mode; after an outside change it rejects "<file> changed after the edit, so Undo would overwrite it."', async () => {
    const { edits, worktree, writes, lastEdit, read, fontSize } = await setup()
    await edits.preview('t1', 'pin-1', await fontSize('base'))
    await edits.apply('t1')
    await edits.undo('t1')
    expect(await read()).toBe(APP)
    expect((await stat(join(worktree, FILE))).mode & 0o777).toBe(0o644)
    expect(writes).toHaveBeenCalledTimes(2)
    expect(lastEdit()).toBeNull()

    await edits.preview('t1', 'pin-1', await fontSize('base'))
    await edits.apply('t1')
    await writeFile(join(worktree, FILE), 'outside')
    await expect(edits.undo('t1')).rejects.toThrow(t('directEdit.undoChanged', { file: FILE }))
    expect(await read()).toBe('outside')
  })

  it('onReset during a preview drops it and keeps applied; sendToAgent sends plan.instruction through sendText', async () => {
    const { edits, sent, state, lastEdit, read, fontSize } = await setup()
    await edits.preview('t1', 'pin-1', await fontSize('base'))
    await edits.apply('t1')
    await edits.preview('t1', 'pin-1', await fontSize('sm'))
    const commands = sent.length
    state.generation = 'g2'
    edits.onReset('t1', 'g2')
    expect(sent.length).toBe(commands)
    expect(lastEdit()).toMatchObject({ edit: null, plan: null, applied: { file: FILE } })
    await edits.undo('t1')
    expect(await read()).toBe(APP)

    const shared = await setup(pin(SOURCE, { component: 'Card', places: 2 }))
    const refused = await shared.edits.preview('t1', 'pin-1', await shared.fontSize('base'))
    expect(refused.plan).toMatchObject({
      ok: false,
      message: t('directEdit.shared', { component: 'Card', places: 2 })
    })
    expect(shared.sent.some(({ type }) => type === 'patch')).toBe(false)
    await shared.edits.sendToAgent('t1')
    expect(shared.sendText).toHaveBeenCalledWith(
      't1',
      refused.plan && !refused.plan.ok ? refused.plan.instruction : ''
    )
  })

  it('a removed pin cancels its preview and Apply is refused for a pin that is gone', async () => {
    const { edits, records, sent, read, lastEdit, fontSize } = await setup()
    const preview = await edits.preview('t1', 'pin-1', await fontSize('base'))
    records.length = 0
    await edits.onPinsChanged('t1')
    expect(sent.at(-1)).toEqual({ type: 'unpatch', editId: preview.id })
    expect(lastEdit()).toBeNull()
    await expect(edits.apply('t1')).rejects.toThrow(t('directEdit.nothingToApply'))

    const kept = await setup()
    await kept.edits.preview('t1', 'pin-1', await kept.fontSize('base'))
    kept.records.length = 0
    await expect(kept.edits.apply('t1')).rejects.toThrow(t('directEdit.pinGone'))
    expect(await kept.read()).toBe(APP)
    expect(await read()).toBe(APP)
  })
})

it('moves an unsent edit to the successor and forgets it without requiring a preview entry', async () => {
  const s = await setup()
  const edit = await s.fontSize('base')
  const before = await s.edits.preview('task', 'pin-1', edit)
  s.edits.moveSession('task', 'next')
  s.edits.reconcile(new Set(['next']))
  await s.edits.apply('next')
  expect(await s.read()).not.toBe(APP)
  expect(s.writes).toHaveBeenCalledWith('next', before.id)
  s.edits.reconcile(new Set())
  await expect(s.edits.undo('next')).rejects.toThrow(t('directEdit.nothingToUndo'))
})
