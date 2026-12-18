import { basename, extname } from 'node:path'
import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/t'
import { readBoundedInWorktree, stateInWorktree } from '../worktree-fs'
import {
  type LinearClient,
  LinearBusy,
  LinearForbidden,
  LinearKeyRejected,
  LinearRefused,
  LinearUnavailable
} from './api'

export const MAX_UPLOAD_BYTES = 10_000_000
const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  md: 'text/markdown'
}

export const UPLOAD_TYPES: readonly string[] = Object.keys(CONTENT_TYPES)

const SECRET_PATTERNS = [
  /lin_api_[A-Za-z0-9]{20,}/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/,
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/,
  /\bxai-[A-Za-z0-9]{20,}/,
  /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/
]

export interface WorktreeFile {
  bytes: Buffer
  name: string
  contentType: string
}

export function holdsSecret(text: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(text))
}

export async function worktreeFile(worktree: string, path: string): Promise<WorktreeFile> {
  const outside = new Error(tEnglish('linear.tools.fileOutside', { path }))
  const state = await stateInWorktree(worktree, path).catch(() => null)
  if (state?.type !== 'file') throw outside
  const extension = extname(path).slice(1).toLowerCase()
  if (!Object.hasOwn(CONTENT_TYPES, extension))
    throw new Error(tEnglish('linear.tools.fileType', { path, types: UPLOAD_TYPES.join(', ') }))
  const bytes = await readBoundedInWorktree(worktree, path, MAX_UPLOAD_BYTES).catch(() => null)
  if (bytes === 'tooLarge') throw new Error(tEnglish('linear.tools.fileTooLarge', { path }))
  if (!bytes) throw outside
  if (extension === 'md' && holdsSecret(bytes.toString('utf8')))
    throw new Error(tEnglish('linear.tools.fileSecret', { path }))
  return { bytes, name: basename(path), contentType: CONTENT_TYPES[extension] }
}

const slot = z.object({
  fileUpload: z.object({
    uploadFile: z.object({
      uploadUrl: z.string(),
      assetUrl: z.string(),
      headers: z.array(z.object({ key: z.string(), value: z.string() }))
    })
  })
})

export async function uploadToLinear(
  client: LinearClient,
  file: WorktreeFile,
  o: { signal: AbortSignal; fetchImpl?: typeof fetch }
): Promise<string> {
  const { fileUpload } = await client(
    `mutation FileUpload($contentType: String!, $filename: String!, $size: Int!) {
      fileUpload(contentType: $contentType, filename: $filename, size: $size) {
        uploadFile { uploadUrl assetUrl headers { key value } }
      }
    }`,
    { contentType: file.contentType, filename: file.name, size: file.bytes.length },
    slot
  )
  const { uploadUrl, assetUrl, headers } = fileUpload.uploadFile
  if (URL.parse(uploadUrl)?.protocol !== 'https:')
    throw new Error(tEnglish('linear.tools.uploadAddress'))
  const sent = new Headers()
  for (const { key, value } of headers)
    if (key.toLowerCase() !== 'authorization') sent.set(key, value)
  sent.set('Content-Type', file.contentType)
  const response = await (o.fetchImpl ?? fetch)(uploadUrl, {
    method: 'PUT',
    redirect: 'error',
    signal: o.signal,
    headers: sent,
    body: new Uint8Array(file.bytes)
  })
  if (!response.ok)
    throw new Error(tEnglish('linear.tools.uploadStatus', { status: response.status }))
  return assetUrl
}

const LINEAR_ERRORS = [
  LinearKeyRejected,
  LinearForbidden,
  LinearBusy,
  LinearRefused,
  LinearUnavailable
]

function uploadError(reason: unknown, path: string): unknown {
  if (LINEAR_ERRORS.some((linearError) => reason instanceof linearError)) return reason
  return new Error(tEnglish('linear.tools.uploadFailed', { path }), { cause: reason })
}

export async function attachFiles(
  client: LinearClient,
  paths: string[],
  o: { worktree: string; signal: AbortSignal; fetchImpl?: typeof fetch }
): Promise<string> {
  const files = await Promise.all(paths.map((path) => worktreeFile(o.worktree, path)))
  const uploads = await Promise.allSettled(files.map((file) => uploadToLinear(client, file, o)))
  const links: string[] = []
  for (const [i, upload] of uploads.entries()) {
    if (upload.status === 'rejected') throw uploadError(upload.reason, paths[i])
    const { name, contentType } = files[i]
    const image = contentType.startsWith('image/') ? '!' : ''
    links.push(`${image}[${name.replace(/[[\]]/g, '')}](${upload.value})`)
  }
  return links.join('\n')
}
