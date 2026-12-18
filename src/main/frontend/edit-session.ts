import { rekey } from '../../shared/rekey'
import { createHash, randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import {
  STYLE_PROPERTIES,
  type EditProperty,
  type EditState,
  type EditTarget,
  type Inspector,
  type StyleEdit
} from '../../shared/direct-edit'
import type { ProjectTheme } from '../../shared/theme'
import type { MolyEvent, PromptReceipt } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import type { SessionManager } from '../agents/session-manager'
import type { PatchExpect, Picker } from '../preview/picker/picker'
import { readInWorktree, stateInWorktree, writeAtomicInWorktree } from '../worktree-fs'
import type { FrontendBatches } from './batch'
import { cssPatchFor, rewriteClasses, tokenOfClass } from './class-edit'
import { planDirectEdit, planSummary, type PlannedEdit } from './direct-edit'
import type { PinBoard } from './pins'
import { readSourceTheme, tokensByCategory } from './theme/project-theme'

export const HMR_WAIT_MS = 5_000

// Fatal decoding keeps the planned text byte-for-byte equal to the file it came from.
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

type Target = Omit<EditTarget, 'inlineStyle'>

// `target` follows the file through Apply and Undo, so later edits find the element as written.
interface Context {
  generation: string
  worktree: string
  targetId: string
  target: Target
  theme: ProjectTheme
}

interface Preview {
  id: string
  pinId: string
  edit: StyleEdit
  plan: PlannedEdit
  generation: string
  worktree: string
  file: string
  bytes: Buffer
  mode: number
  target: Target
  edited: Target
  patched: boolean
}

// A written edit whose patch stays on the page until hot reload shows the change.
interface HotReloadWait {
  editId: string
  generation: string
  timer: ReturnType<typeof setTimeout>
}

interface Written {
  editId: string
  pinId: string
  worktree: string
  file: string
  previous: Buffer
  mode: number
  hash: string
  target: Target
}

interface SessionEdits {
  sessionId: string
  contexts: Map<string, Context>
  preview: Preview | null
  wait: HotReloadWait | null
  written: Written | null
  notice: string | null
  queue: Promise<unknown>
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function decode(bytes: Buffer): string | null {
  try {
    return utf8.decode(bytes)
  } catch {
    return null
  }
}

async function readFileState(
  worktree: string,
  file: string
): Promise<{ bytes: Buffer; mode: number } | null> {
  const [bytes, state] = await Promise.all([
    readInWorktree(worktree, file),
    stateInWorktree(worktree, file)
  ])
  return bytes && state?.type === 'file' ? { bytes, mode: state.mode } : null
}

function currentValues(
  classes: string[],
  theme: ProjectTheme
): Partial<Record<EditProperty, string>> {
  if (theme.tailwind === null) return {}
  return Object.fromEntries(
    STYLE_PROPERTIES.flatMap((property) => {
      const token = tokenOfClass(classes.join(' '), property, theme)
      return token ? [[property, token.name]] : []
    })
  )
}

// The target as the file shows it once the edit is written.
function editedTarget(target: Target, edit: StyleEdit, theme: ProjectTheme): Target {
  if (edit.property === 'text') return { ...target, text: edit.text }
  if (theme.tailwind === null) return target
  const rewritten = rewriteClasses(target.classes.join(' '), edit, theme)
  return 'classes' in rewritten
    ? { ...target, classes: rewritten.classes.split(/\s+/).filter(Boolean) }
    : target
}

// Only what the patch does not set itself: classes the edit adds, or new text. An edit without
// Tailwind expects nothing, so its hot reload is never confirmed.
function expectOf(edit: StyleEdit, before: Target, after: Target): PatchExpect {
  return {
    classIncludes: after.classes.filter((name) => !before.classes.includes(name)),
    text: edit.property === 'text' ? edit.text : null
  }
}

export class DirectEdits {
  private readonly entries = new Map<string, SessionEdits>()
  private readonly writeListeners = new Set<(sessionId: string, editId: string) => void>()

  constructor(
    private readonly deps: {
      pins: Pick<PinBoard, 'records'>
      picker: Pick<Picker, 'send' | 'generation'>
      sessions: Pick<SessionManager, 'withTaskWrite'>
      batches: Pick<FrontendBatches, 'sendText'>
      emit: (event: MolyEvent) => void
      worktreeOf: (sessionId: string) => string
    }
  ) {}

  inspect(sessionId: string, pinId: string): Promise<Inspector> {
    return this.run(sessionId, async () => {
      const { target, theme } = await this.contextOf(sessionId, pinId)
      return {
        pinId,
        tokens: tokensByCategory(theme),
        current: currentValues(target.classes, theme),
        text: target.text || null,
        unavailable: theme.unavailable,
        producerCount: target.producerCount
      }
    })
  }

  preview(sessionId: string, pinId: string, edit: StyleEdit): Promise<EditState> {
    return this.run(sessionId, async () => {
      const entry = this.entry(sessionId)
      const stale = this.takePatches(entry)
      entry.notice = null
      await this.unpatch(sessionId, stale)
      const context = await this.contextOf(sessionId, pinId)
      const { worktree, target, theme, targetId } = context
      const file = await readFileState(worktree, target.file)
      if (!file) throw new Error(t('directEdit.stale', { file: target.file }))
      const source = decode(file.bytes)
      if (source === null) throw new Error(t('directEdit.notText', { file: target.file }))
      const { properties } = await this.deps.picker.send(sessionId, {
        type: 'inlineStyle',
        targetId
      })
      if (properties === null) throw new Error(t('directEdit.pickAgain'))
      const preview: Preview = {
        id: randomUUID(),
        pinId,
        edit,
        plan: planDirectEdit(source, { ...target, inlineStyle: properties }, edit, theme),
        generation: context.generation,
        worktree,
        file: target.file,
        bytes: file.bytes,
        mode: file.mode,
        target,
        edited: editedTarget(target, edit, theme),
        patched: false
      }
      entry.preview = preview
      if (preview.plan.ok) {
        try {
          const { patched } = await this.deps.picker.send(sessionId, {
            type: 'patch',
            editId: preview.id,
            targetId,
            css: cssPatchFor(edit),
            text: edit.property === 'text' ? edit.text : null,
            expect: expectOf(edit, target, preview.edited)
          })
          if (patched === 0 || entry.preview !== preview) throw new Error(t('directEdit.pickAgain'))
          preview.patched = true
        } catch (error) {
          await this.fail(sessionId, entry, preview)
          throw error
        }
      }
      this.publish(sessionId)
      return this.previewState(entry, preview)
    })
  }

  cancel(sessionId: string): Promise<void> {
    return this.run(sessionId, async () => {
      const entry = this.entry(sessionId)
      const patches = this.takePatches(entry)
      entry.notice = null
      this.publish(sessionId)
      await this.unpatch(sessionId, patches)
    })
  }

  onPinsChanged(sessionId: string): Promise<void> {
    return this.run(sessionId, async () => {
      const entry = this.entry(sessionId)
      for (const pinId of entry.contexts.keys())
        if (!this.pinExists(sessionId, pinId)) entry.contexts.delete(pinId)
      if (!entry.preview || this.pinExists(sessionId, entry.preview.pinId)) return
      const patches = this.takePatches(entry)
      this.publish(sessionId)
      await this.unpatch(sessionId, patches)
    })
  }

  apply(sessionId: string): Promise<void> {
    return this.run(sessionId, async () => {
      const entry = this.entry(sessionId)
      const preview = entry.preview
      const plan = preview?.plan
      if (!preview || !plan?.ok) throw new Error(t('directEdit.nothingToApply'))
      if (!this.pinExists(sessionId, preview.pinId)) {
        await this.fail(sessionId, entry, preview)
        throw new Error(t('directEdit.pinGone'))
      }
      try {
        await this.deps.sessions.withTaskWrite(sessionId, async () => {
          const current = await readFileState(preview.worktree, preview.file)
          if (current?.mode !== preview.mode || !current.bytes.equals(preview.bytes))
            throw new Error(t('directEdit.stale', { file: preview.file }))
          const after = Buffer.from(plan.after, 'utf8')
          await writeAtomicInWorktree(preview.worktree, preview.file, after, preview.mode)
          entry.written = {
            editId: preview.id,
            pinId: preview.pinId,
            worktree: preview.worktree,
            file: preview.file,
            previous: preview.bytes,
            mode: preview.mode,
            hash: sha256(after),
            target: preview.target
          }
        })
      } catch (error) {
        await this.fail(sessionId, entry, preview)
        throw error
      }
      const context = entry.contexts.get(preview.pinId)
      if (context) context.target = preview.edited
      this.notifyWrite(sessionId, preview.id)
      if (entry.preview === preview) {
        entry.preview = null
        this.waitForHotReload(entry, preview)
      }
      this.publish(sessionId)
    })
  }

  undo(sessionId: string): Promise<void> {
    return this.run(sessionId, async () => {
      const entry = this.entry(sessionId)
      const written = entry.written
      if (!written) throw new Error(t('directEdit.nothingToUndo'))
      await this.deps.sessions.withTaskWrite(sessionId, async () => {
        const current = await readFileState(written.worktree, written.file)
        if (current?.mode !== written.mode || sha256(current.bytes) !== written.hash)
          throw new Error(t('directEdit.undoChanged', { file: written.file }))
        await writeAtomicInWorktree(written.worktree, written.file, written.previous, written.mode)
      })
      const context = entry.contexts.get(written.pinId)
      if (context) context.target = written.target
      entry.written = null
      this.notifyWrite(sessionId, written.editId)
      const patches = this.takePatches(entry)
      entry.notice = null
      this.publish(sessionId)
      await this.unpatch(sessionId, patches)
    })
  }

  sendToAgent(sessionId: string): Promise<PromptReceipt> {
    return this.run(sessionId, async () => {
      const entry = this.entry(sessionId)
      const preview = entry.preview
      const plan = preview?.plan
      if (!preview || !plan || plan.ok) throw new Error(t('directEdit.nothingToSend'))
      const receipt = await this.deps.batches.sendText(sessionId, plan.instruction)
      if (entry.preview === preview) entry.preview = null
      this.publish(sessionId)
      return receipt
    })
  }

  // A new document has no patch to remove, and the file write it may hide stays undoable.
  onReset(sessionId: string, generation: string): void {
    const entry = this.entries.get(sessionId)
    if (!entry) return
    if (entry.preview?.generation !== generation) entry.preview = null
    if (entry.wait && entry.wait.generation !== generation) {
      clearTimeout(entry.wait.timer)
      entry.wait = null
    }
    for (const [pinId, context] of entry.contexts)
      if (context.generation !== generation) entry.contexts.delete(pinId)
    this.publish(sessionId)
  }

  onPatched(sessionId: string, editId: string, generation: string): void {
    const entry = this.entries.get(sessionId)
    const wait = entry?.wait
    if (!entry || wait?.editId !== editId || wait.generation !== generation) return
    clearTimeout(wait.timer)
    entry.wait = null
    entry.notice = null
    this.publish(sessionId)
    this.release(sessionId, entry, editId)
  }

  onWrite(cb: (sessionId: string, editId: string) => void): () => void {
    this.writeListeners.add(cb)
    return () => {
      this.writeListeners.delete(cb)
    }
  }

  moveSession(from: string, to: string): void {
    rekey(this.entries, from, to)
  }

  reconcile(sessionIds: ReadonlySet<string>): void {
    for (const id of this.entries.keys()) if (!sessionIds.has(id)) this.forget(id)
  }

  forget(sessionId: string): void {
    const wait = this.entries.get(sessionId)?.wait
    if (wait) clearTimeout(wait.timer)
    this.entries.delete(sessionId)
  }

  dispose(): void {
    for (const sessionId of [...this.entries.keys()]) this.forget(sessionId)
  }

  private pinExists(sessionId: string, pinId: string): boolean {
    return this.deps.pins.records(sessionId).some(({ view }) => view.id === pinId)
  }

  private async contextOf(sessionId: string, pinId: string): Promise<Context> {
    const entry = this.entry(sessionId)
    const record = this.deps.pins.records(sessionId).find(({ view }) => view.id === pinId)
    if (!record) {
      entry.contexts.delete(pinId)
      throw new Error(t('directEdit.unavailable'))
    }
    const cached = entry.contexts.get(pinId)
    if (cached && cached.generation === this.deps.picker.generation(sessionId)) return cached
    const target = record.view.target
    const source = record.locations[0]
    const raw = record.raw[0]
    const picked = target.kind === 'element' && target.elements.length === 1 ? target : null
    const element = picked?.elements[0]
    if (!element || !raw || record.raw.length !== 1 || !source?.verified)
      throw new Error(t('directEdit.unavailable'))
    const generation = this.deps.picker.generation(sessionId)
    if (!generation || record.generation !== generation) throw new Error(t('directEdit.pickAgain'))
    const worktree = await realpath(this.deps.worktreeOf(sessionId))
    const theme = await readSourceTheme(worktree, source.file, {
      cssEntries: () => this.deps.picker.send(sessionId, { type: 'cssEntries' }),
      rootVariables: async () =>
        (await this.deps.picker.send(sessionId, { type: 'rootVariables' })).variables
    })
    const { tag, classes, text } = element.element
    const { shared, producerCount } = element.located
    const context: Context = {
      generation,
      worktree,
      targetId: raw.targetId,
      target: { file: source.file, line: source.line, tag, classes, text, shared, producerCount },
      theme
    }
    entry.contexts.set(pinId, context)
    return context
  }

  private waitForHotReload(entry: SessionEdits, preview: Preview): void {
    const timer = setTimeout(() => {
      if (entry.wait?.editId !== preview.id) return
      entry.wait = null
      entry.notice = t('directEdit.noHotReload')
      this.publish(entry.sessionId)
      this.release(entry.sessionId, entry, preview.id)
    }, HMR_WAIT_MS)
    entry.wait = { editId: preview.id, generation: preview.generation, timer }
  }

  // Drops the preview and the hot reload wait, returning the patches the page still shows.
  private takePatches(entry: SessionEdits): string[] {
    const patches: string[] = []
    if (entry.preview?.patched) patches.push(entry.preview.id)
    if (entry.wait) {
      clearTimeout(entry.wait.timer)
      patches.push(entry.wait.editId)
    }
    entry.preview = null
    entry.wait = null
    return patches
  }

  private async unpatch(sessionId: string, editIds: string[]): Promise<void> {
    for (const editId of editIds)
      await this.deps.picker.send(sessionId, { type: 'unpatch', editId })
  }

  private release(sessionId: string, entry: SessionEdits, editId: string): void {
    this.unpatch(sessionId, [editId]).catch((error: unknown) => {
      entry.notice = error instanceof Error ? error.message : String(error)
      this.publish(sessionId)
    })
  }

  // The failure being reported matters more than one from removing its patch.
  private async fail(sessionId: string, entry: SessionEdits, preview: Preview): Promise<void> {
    if (entry.preview === preview) entry.preview = null
    this.publish(sessionId)
    await this.unpatch(sessionId, [preview.id]).catch(() => undefined)
  }

  private notifyWrite(sessionId: string, editId: string): void {
    for (const listener of this.writeListeners) listener(sessionId, editId)
  }

  private previewState(entry: SessionEdits, preview: Preview): EditState {
    return {
      id: preview.id,
      pinId: preview.pinId,
      edit: preview.edit,
      plan: planSummary(preview.plan),
      applied: entry.written && { file: entry.written.file },
      notice: entry.notice
    }
  }

  private stateOf(entry: SessionEdits): EditState | null {
    const { preview, written, notice } = entry
    if (preview) return this.previewState(entry, preview)
    if (!written) return null
    const { editId: id, pinId, file } = written
    return { id, pinId, edit: null, plan: null, applied: { file }, notice }
  }

  private publish(sessionId: string): void {
    const entry = this.entries.get(sessionId)
    this.deps.emit({ type: 'frontend-edit', sessionId, edit: entry ? this.stateOf(entry) : null })
  }

  // One operation per task at a time, so a preview never lands on top of an apply.
  private run<T>(sessionId: string, operation: () => Promise<T>): Promise<T> {
    const entry = this.entry(sessionId)
    const result = entry.queue.then(operation)
    entry.queue = result.catch(() => undefined)
    return result
  }

  private entry(sessionId: string): SessionEdits {
    let entry = this.entries.get(sessionId)
    if (!entry) {
      const entries = this.entries
      const created: SessionEdits = {
        get sessionId() {
          return [...entries].find(([, value]) => value === created)?.[0] ?? sessionId
        },
        contexts: new Map(),
        preview: null,
        wait: null,
        written: null,
        notice: null,
        queue: Promise.resolve()
      }
      entry = created
      this.entries.set(sessionId, entry)
    }
    return entry
  }
}
