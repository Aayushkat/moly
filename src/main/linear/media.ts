import type { LinearCredential } from './credentials'
import { tEnglish } from '../../renderer/src/strings/t'
import { imageTypeOf } from '../../shared/prompt-images'
import type { ToolImage } from '../comms/command-registry'
import type { IssueFields } from './issues'

export const MAX_IMAGE_BYTES = 3_750_000
export const MAX_READ_IMAGES = 5
export const MAX_READ_IMAGE_BYTES = 5_000_000

const UPLOADS_HOST = 'uploads.linear.app'
// Upload URLs usually carry no extension, so an attachment is a file only when its path names a non-image type; the bytes decide the rest.
const FILE_PATH = /\.(?!(?:png|jpe?g|gif|webp)$)[a-z0-9]+$/i
// A link name may hold one level of brackets, so a linked image `[![a](u)](v)` is one link whose name is the image.
const MARKDOWN_LINK = /(!?)\[((?:[^[\]]|\[[^[\]]*\])*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g

export interface MediaLink {
  name: string
  url: string
}

function isUploadUrl(raw: string): boolean {
  const url = URL.parse(raw)
  return (
    url?.protocol === 'https:' &&
    url.host === UPLOADS_HOST &&
    url.username === '' &&
    url.password === ''
  )
}

export function issueMedia(
  markdown: string,
  attachments: IssueFields['attachments'] = []
): { images: MediaLink[]; files: MediaLink[] } {
  const images: MediaLink[] = []
  const files: MediaLink[] = []
  const seen = new Set<string>()
  const add = (list: MediaLink[], name: string, url: string): void => {
    if (!isUploadUrl(url) || seen.has(url)) return
    seen.add(url)
    list.push({ name, url })
  }
  const visit = (text: string): void => {
    for (const [, bang, name, url] of text.matchAll(MARKDOWN_LINK)) {
      visit(name)
      add(bang ? images : files, name, url)
    }
  }
  visit(markdown)
  for (const { title, url } of attachments) {
    add(FILE_PATH.test(URL.parse(url)?.pathname ?? '') ? files : images, title, url)
  }
  return { images, files }
}

// The text up to `end`, carried on to the end of a link that `end` cuts, so a page boundary hides no link.
export function throughLink(text: string, end: number): string {
  const cut = [...text.matchAll(MARKDOWN_LINK)].find(
    ({ index, 0: link }) => index < end && index + link.length > end
  )
  return text.slice(0, cut ? cut.index + cut[0].length : end)
}

class ImageNotShown extends Error {}

async function readCapped(response: Response): Promise<Buffer> {
  if (Number(response.headers.get('Content-Length')) > MAX_IMAGE_BYTES) {
    await response.body?.cancel()
    throw new ImageNotShown(tEnglish('linear.tools.imageTooLarge'))
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength
    if (size > MAX_IMAGE_BYTES) throw new ImageNotShown(tEnglish('linear.tools.imageTooLarge'))
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

export async function fetchLinearImage(
  key: LinearCredential,
  url: string,
  o: { signal: AbortSignal; fetchImpl?: typeof fetch }
): Promise<ToolImage> {
  if (!isUploadUrl(url)) throw new ImageNotShown(tEnglish('linear.tools.imageUrl'))
  let bytes: Buffer
  try {
    const response = await (o.fetchImpl ?? fetch)(url, {
      headers: { Authorization: key },
      redirect: 'error',
      signal: o.signal
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new ImageNotShown(tEnglish('linear.tools.imageFailed'))
    }
    bytes = await readCapped(response)
  } catch (error) {
    throw error instanceof ImageNotShown
      ? error
      : new ImageNotShown(tEnglish('linear.tools.imageFailed'))
  }
  const mimeType = imageTypeOf(bytes)
  if (!mimeType) throw new ImageNotShown(tEnglish('linear.tools.imageNotImage'))
  return { data: bytes.toString('base64'), mimeType }
}

export function keepWithinBudget(
  results: (ToolImage | Error)[],
  budget: number
): { kept: boolean; reason?: string }[] {
  let total = 0
  let full = false
  return results.map((result) => {
    if (result instanceof Error) return { kept: false, reason: result.message }
    const size = Buffer.byteLength(result.data, 'base64')
    full ||= total + size > budget
    if (full) return { kept: false, reason: tEnglish('linear.tools.imageOverBudget') }
    total += size
    return { kept: true }
  })
}
