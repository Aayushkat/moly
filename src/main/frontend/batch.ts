import type { WebContents } from 'electron'
import { MAX_BATCH_PINS, pinElements, type BatchInput, type Size } from '../../shared/frontend-mode'
import { base64Bytes, MAX_IMAGES, messageImagesFit } from '../../shared/prompt-images'
import type { PreviewState, PromptImage, PromptReceipt } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import type { SessionManager } from '../agents/session-manager'
import { runInPage } from '../preview/page-script'
import { PICKER_COMMAND_MS } from '../preview/picker/picker'
import { snippetOf } from '../preview/source-locator'
import { isRecord } from '../../shared/record'
import { readInWorktree } from '../worktree-fs'
import {
  buildBatchPrompt,
  fitContext,
  mergeSnippets,
  type DescribedPin,
  type Snippet
} from './annotation'
import type { PinBoard } from './pins'

const VIEWPORT_SCRIPT = '({ width: innerWidth, height: innerHeight })'

function readViewport(value: unknown): Size {
  if (!isRecord(value)) throw new Error(t('frontend.unreadableReply'))
  const { width, height } = value
  if (typeof width !== 'number' || typeof height !== 'number' || !(width > 0) || !(height > 0))
    throw new Error(t('frontend.unreadableReply'))
  return { width: Math.round(width), height: Math.round(height) }
}

export class FrontendBatches {
  private readonly sending = new Set<string>()

  constructor(
    private readonly deps: {
      pins: Pick<PinBoard, 'records' | 'forgetPins' | 'captured'>
      sessions: Pick<SessionManager, 'sendPrompt'>
      previews: {
        get(sessionId: string): Pick<PreviewState, 'url'> | null
        webContentsFor(sessionId: string): Pick<WebContents, 'executeJavaScript'> | null
      }
      worktreeOf: (sessionId: string) => string
    }
  ) {}

  async send(sessionId: string, { pins }: BatchInput): Promise<PromptReceipt> {
    if (pins.length === 0) throw new Error(t('frontend.nothingToSend'))
    if (pins.length > MAX_BATCH_PINS)
      throw new Error(t('frontend.tooManyBatchPins', { max: MAX_BATCH_PINS }))
    const ids = pins.map(({ pinId }) => pinId)
    if (ids.some((id) => this.sending.has(id))) throw new Error(t('frontend.pinSending'))
    for (const id of ids) this.sending.add(id)
    try {
      return await this.sendPins(sessionId, pins)
    } finally {
      for (const id of ids) this.sending.delete(id)
    }
  }

  private async sendPins(sessionId: string, pins: BatchInput['pins']): Promise<PromptReceipt> {
    await this.deps.pins.captured(
      sessionId,
      pins.map(({ pinId }) => pinId)
    )
    const records = this.deps.pins.records(sessionId)
    const chosen = pins
      .map((pin) => {
        const record = records.find(({ view }) => view.id === pin.pinId)
        if (!record) throw new Error(t('frontend.pinGone'))
        return { pin, record }
      })
      .sort((a, b) => a.record.view.n - b.record.view.n)
    const revisions = chosen.map(({ record }) => record.revision)
    const images: PromptImage[] = []
    const described = chosen.map(({ pin, record }, index): DescribedPin => {
      const own = [...pin.images, ...(record.crop ? [record.crop] : [])]
      const positions = own.map((_, i) => images.length + i + 1)
      images.push(...own)
      return { n: index + 1, target: record.view.target, note: pin.note, images: positions }
    })
    const { reason } = messageImagesFit(images.map(({ data }) => base64Bytes(data)))
    if (reason === 'count')
      throw new Error(t('frontend.tooManyBatchImages', { max: MAX_IMAGES, count: images.length }))
    if (reason === 'bytes') throw new Error(t('images.messageTooLarge'))
    const page = await this.page(sessionId)
    const snippets = await this.snippets(sessionId, described)
    const text = buildBatchPrompt({
      ...page,
      pins: described,
      snippets: fitContext(described, mergeSnippets(snippets)).snippets
    })
    if (chosen.some(({ record }, i) => record.revision !== revisions[i]))
      throw new Error(t('frontend.pinChanged'))
    const receipt = await this.deps.sessions.sendPrompt(sessionId, text, images)
    const current = this.deps.pins.records(sessionId)
    this.deps.pins.forgetPins(
      sessionId,
      chosen
        .filter(
          ({ record }, i) =>
            current.find(({ view }) => view.id === record.view.id)?.revision === revisions[i]
        )
        .map(({ record }) => record.view.id)
    )
    return receipt
  }

  async sendText(sessionId: string, text: string): Promise<PromptReceipt> {
    const page = await this.page(sessionId)
    return this.deps.sessions.sendPrompt(
      sessionId,
      buildBatchPrompt({ ...page, pins: [], snippets: [], text }),
      []
    )
  }

  private async page(sessionId: string): Promise<{ pageUrl: string; viewport: Size }> {
    const pageUrl = this.deps.previews.get(sessionId)?.url
    const wc = this.deps.previews.webContentsFor(sessionId)
    if (!pageUrl || !wc) throw new Error(t('frontend.noPreview'))
    return {
      pageUrl,
      viewport: readViewport(await runInPage(wc, VIEWPORT_SCRIPT, PICKER_COMMAND_MS))
    }
  }

  // Read fresh, so a snippet shows the file as the agent will find it.
  private async snippets(sessionId: string, pins: DescribedPin[]): Promise<Snippet[]> {
    const worktree = this.deps.worktreeOf(sessionId)
    const files = new Map<string, Promise<string | null>>()
    const read = (file: string): Promise<string | null> => {
      let text = files.get(file)
      if (!text) {
        text = readInWorktree(worktree, file).then((bytes) => bytes?.toString('utf8') ?? null)
        files.set(file, text)
      }
      return text
    }
    const snippets: Snippet[] = []
    for (const { target } of pins)
      for (const {
        located: { source }
      } of pinElements(target)) {
        if (!source) continue
        const text = await read(source.file)
        if (text === null) continue
        const snippet = snippetOf(text, source.line)
        // The file may have shrunk below the pinned line since the pick.
        if (snippet.startLine <= snippet.endLine) snippets.push({ file: source.file, ...snippet })
      }
    return snippets
  }
}
