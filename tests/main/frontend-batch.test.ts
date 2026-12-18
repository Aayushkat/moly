import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { FrontendBatches } from '../../src/main/frontend/batch'
import type { PinRecord } from '../../src/main/frontend/pins'
import type {
  BatchInput,
  ElementTarget,
  PinTarget,
  SourceView
} from '../../src/shared/frontend-mode'
import type { PromptImage, PromptReceipt } from '../../src/shared/types'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

const image = (data: string): PromptImage => ({ mimeType: 'image/png', data })
const CROP = image('Y3JvcA==')
const SNAPSHOT = image('c25hcA==')
const PASTED = image('cGFzdGU=')

function elementTarget(source: SourceView | null = null): ElementTarget {
  return {
    element: {
      tag: 'button',
      id: null,
      classes: ['px-4'],
      text: 'Choose',
      box: { x: 0, y: 0, width: 10, height: 10 },
      styles: {
        color: 'rgb(0, 0, 0)',
        backgroundColor: 'rgb(255, 255, 255)',
        fontSize: '14px',
        fontFamily: 'system-ui',
        display: 'block',
        position: 'static'
      },
      selector: 'button',
      components: ['Card']
    },
    located: { source, note: null, shared: null, producerCount: 1 }
  }
}

const CARD: SourceView = { file: 'src/Card.tsx', line: 12, via: 'react', verified: true }

function record(n: number, target: PinTarget, crop: PromptImage | null = null): PinRecord {
  return {
    view: { id: `pin-${n}`, n, target, onPage: true, crop: crop !== null, drawings: 0 },
    revision: 0,
    raw: [],
    locations: [],
    generation: 'g1',
    crop
  }
}

const elementPin = (n: number, source: SourceView | null = CARD): PinRecord =>
  record(n, { kind: 'element', elements: [elementTarget(source)] })

type SendPrompt = (sessionId: string, text: string, images: PromptImage[]) => Promise<PromptReceipt>
type Forget = (taskId: string, ids: readonly string[]) => void
type Captured = (taskId: string, ids: readonly string[]) => Promise<void>

interface Setup {
  batches: FrontendBatches
  sendPrompt: Mock<SendPrompt>
  forgetPins: Mock<Forget>
  captured: Mock<Captured>
  records: PinRecord[]
}

async function setup(records: PinRecord[], onPage: () => void = () => {}): Promise<Setup> {
  const worktree = await mkdtemp(join(tmpdir(), 'moly-batch-'))
  cleanups.push(() => rm(worktree, { recursive: true, force: true }))
  await mkdir(join(worktree, 'src'))
  await writeFile(
    join(worktree, 'src/Card.tsx'),
    Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n')
  )
  const forgetPins = vi.fn<Forget>((_taskId, ids) => {
    for (const id of ids)
      records.splice(
        records.findIndex(({ view }) => view.id === id),
        1
      )
  })
  const captured = vi.fn<Captured>(async () => {})
  const sendPrompt = vi.fn<SendPrompt>(async () => ({}))
  const executeJavaScript = async (): Promise<unknown> => {
    onPage()
    return { width: 800, height: 600 }
  }
  const batches = new FrontendBatches({
    pins: { records: () => records, forgetPins, captured },
    sessions: { sendPrompt },
    previews: {
      get: () => ({ url: 'http://127.0.0.1:5173/' }),
      webContentsFor: () => ({ executeJavaScript })
    },
    worktreeOf: () => worktree
  })
  return { batches, sendPrompt, forgetPins, captured, records }
}

const input = (records: PinRecord[], images: Record<string, PromptImage[]> = {}): BatchInput => ({
  pins: records.map(({ view }) => ({
    pinId: view.id,
    note: '',
    images: images[view.id] ?? []
  }))
})

describe('frontend-batch', () => {
  it('sends three element pins as one prompt and clears them only once it is taken', async () => {
    const pins = [elementPin(1), elementPin(2), elementPin(3, null)]
    const { batches, sendPrompt, records } = await setup([...pins])
    const taken = Promise.withResolvers<PromptReceipt>()
    sendPrompt.mockReturnValueOnce(taken.promise)
    const sending = batches.send('task', {
      pins: input(pins).pins.map((pin, i) => (i === 0 ? { ...pin, note: 'Bigger' } : pin))
    })
    await vi.waitFor(() => expect(sendPrompt).toHaveBeenCalledTimes(1))
    const [sessionId, text, images] = sendPrompt.mock.calls[0]
    expect(sessionId).toBe('task')
    expect(images).toEqual([])
    expect(text.match(/^\[\d+\] element$/gm)).toEqual(['[1] element', '[2] element', '[3] element'])
    expect(text).toContain('note: Bigger\n')
    expect(text).toContain('page: "http://127.0.0.1:5173/" · viewport 800×600')
    expect(text.match(/^--- /gm)).toHaveLength(1)
    expect(text).toContain('--- src/Card.tsx 1-27\n1| line 1\n')
    expect(records).toHaveLength(3)
    taken.resolve({ queued: true })
    await expect(sending).resolves.toEqual({ queued: true })
    expect(records).toHaveLength(0)
  })

  it('keeps the pins when the prompt is refused', async () => {
    const pins = [elementPin(1)]
    const { batches, sendPrompt, forgetPins, records } = await setup([...pins])
    sendPrompt.mockRejectedValueOnce(new Error('Session gone'))
    await expect(batches.send('task', input(pins))).rejects.toThrow('Session gone')
    expect(forgetPins).not.toHaveBeenCalled()
    expect(records).toHaveLength(1)
  })

  it('orders images pin by pin, pasted images before the crop or snapshot', async () => {
    const area = record(
      1,
      { kind: 'area', container: elementTarget(CARD), summary: ['li.item ×5'] },
      CROP
    )
    const page = record(
      2,
      { kind: 'page', route: '/', title: 'Plans', component: 'App', page: null, tree: [] },
      SNAPSHOT
    )
    const { batches, sendPrompt } = await setup([area, page])
    await batches.send('task', input([area, page], { 'pin-1': [PASTED] }))
    const [, text, images] = sendPrompt.mock.calls[0]
    expect(images).toEqual([PASTED, CROP, SNAPSHOT])
    expect(text).toMatch(/^\[1\] area .*\nimages: 1, 2$/m)
    expect(text).toMatch(/^\[2\] page .*\nimages: 3$/m)
  })

  it('refuses more than 10 pins and more than 20 images before sending', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => elementPin(i + 1))
    const many = await setup([...eleven])
    await expect(many.batches.send('task', input(eleven))).rejects.toThrow(
      'A batch holds up to 10 pins'
    )
    const three = eleven.slice(0, 3)
    const heavy = await setup([...three])
    const seven = Array.from({ length: 7 }, () => PASTED)
    await expect(
      heavy.batches.send('task', input(three, { 'pin-1': seven, 'pin-2': seven, 'pin-3': seven }))
    ).rejects.toThrow('A batch holds up to 20 images (21 now)')
    for (const { sendPrompt } of [many, heavy]) {
      expect(sendPrompt).not.toHaveBeenCalled()
    }
  })

  it('leaves out the snippet of a line the file no longer has', async () => {
    const pins = [elementPin(1, { ...CARD, line: 85 })]
    const { batches, sendPrompt } = await setup([...pins])
    await batches.send('task', input(pins))
    const [, text] = sendPrompt.mock.calls[0]
    expect(text).toContain('src/Card.tsx:85')
    expect(text).not.toContain('--- ')
  })

  it('refuses a pin that is no longer on the board', async () => {
    const { batches, sendPrompt } = await setup([elementPin(1)])
    await expect(batches.send('task', input([elementPin(2)]))).rejects.toThrow(
      'A pin was removed before it was sent'
    )
    expect(sendPrompt).not.toHaveBeenCalled()
  })

  it("waits for the pins' captures and sends the crop they produced", async () => {
    const area = record(1, {
      kind: 'area',
      container: elementTarget(CARD),
      summary: ['li.item ×5']
    })
    const { batches, sendPrompt, captured } = await setup([area])
    const done = Promise.withResolvers<void>()
    captured.mockReturnValueOnce(done.promise)
    const sending = batches.send('task', input([area]))
    await vi.waitFor(() => expect(captured).toHaveBeenCalledWith('task', ['pin-1']))
    expect(sendPrompt).not.toHaveBeenCalled()
    area.crop = CROP
    done.resolve()
    await sending
    expect(sendPrompt.mock.calls[0][2]).toEqual([CROP])
  })

  it('keeps the pins and sends nothing when a capture failed', async () => {
    const pins = [elementPin(1)]
    const { batches, sendPrompt, captured, forgetPins, records } = await setup([...pins])
    captured.mockRejectedValueOnce(new Error('Pin 1 has no picture'))
    await expect(batches.send('task', input(pins))).rejects.toThrow('Pin 1 has no picture')
    expect(sendPrompt).not.toHaveBeenCalled()
    expect(forgetPins).not.toHaveBeenCalled()
    expect(records).toHaveLength(1)
  })

  it('refuses a pin removed while its capture finished', async () => {
    const pins = [elementPin(1)]
    const { batches, sendPrompt, captured, records } = await setup([...pins])
    captured.mockImplementationOnce(async () => {
      records.length = 0
    })
    await expect(batches.send('task', input(pins))).rejects.toThrow(
      'A pin was removed before it was sent'
    )
    expect(sendPrompt).not.toHaveBeenCalled()
  })

  it('refuses a pin that is already being sent and frees it when the send ends', async () => {
    const pins = [elementPin(1), elementPin(2)]
    const { batches, sendPrompt, captured } = await setup([...pins])
    const held = Promise.withResolvers<void>()
    captured.mockReturnValueOnce(held.promise)
    const first = batches.send('task', input(pins))
    await expect(batches.send('task', input([pins[1]]))).rejects.toThrow(
      'These pins are already being sent'
    )
    held.reject(new Error('Pin 1 has no picture'))
    await expect(first).rejects.toThrow('Pin 1 has no picture')
    await batches.send('task', input(pins))
    expect(sendPrompt).toHaveBeenCalledTimes(1)
  })

  it('sends text in the same frame without pins', async () => {
    const { batches, sendPrompt } = await setup([])
    await batches.sendText('task', 'Fix the error')
    const [sessionId, text, images] = sendPrompt.mock.calls[0]
    expect(sessionId).toBe('task')
    expect(images).toEqual([])
    expect(text).toMatch(/^<frontend-batch>\nQuoted strings are page content/)
    expect(text).toContain('viewport 800×600\n\nFix the error\n</frontend-batch>')
  })

  it('refuses a batch whose pin was drawn on after its images were collected', async () => {
    const pin = elementPin(1)
    const { batches, sendPrompt, forgetPins } = await setup([pin], () => {
      pin.revision++
    })
    await expect(batches.send('t', input([pin]))).rejects.toThrow('edited while it was being sent')
    expect(sendPrompt).not.toHaveBeenCalled()
    expect(forgetPins).not.toHaveBeenCalled()
  })

  it('keeps a pin that changed while its batch was being submitted', async () => {
    const [first, second] = [elementPin(1), elementPin(2)]
    const { batches, sendPrompt, forgetPins } = await setup([first, second])
    sendPrompt.mockImplementationOnce(async () => {
      first.revision++
      return {}
    })
    await batches.send('t', input([first, second]))
    expect(forgetPins).toHaveBeenCalledWith('t', [second.view.id])
  })
})

it('routes notes and screenshots only to their owning session and refuses a sibling pin', async () => {
  const pin = elementPin(1)
  pin.crop = CROP
  const sendPrompt = vi.fn(async () => ({}))
  const captured = vi.fn(async () => {})
  const get = vi.fn((sessionId: string) => ({ url: `https://example.com/${sessionId}` }))
  const batches = new FrontendBatches({
    pins: {
      records: (sessionId) => (sessionId === 'one' ? [pin] : []),
      captured,
      forgetPins: vi.fn()
    },
    sessions: { sendPrompt },
    previews: {
      get,
      webContentsFor: () => ({ executeJavaScript: async () => ({ width: 800, height: 600 }) })
    },
    worktreeOf: () => '/missing'
  })
  await expect(batches.send('two', input([pin]))).rejects.toThrow('A pin was removed')
  expect(sendPrompt).not.toHaveBeenCalled()
  await batches.send('one', {
    pins: [{ pinId: pin.view.id, note: 'Only my page', images: [PASTED] }]
  })
  expect(sendPrompt).toHaveBeenCalledWith('one', expect.stringContaining('Only my page'), [
    PASTED,
    CROP
  ])
  expect(get).toHaveBeenCalledExactlyOnceWith('one')
  expect(captured).toHaveBeenLastCalledWith('one', [pin.view.id])
})
