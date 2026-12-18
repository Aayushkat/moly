import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type LinearClient, LinearKeyRejected, linearClient } from '../../src/main/linear/api'
import { addComment } from '../../src/main/linear/changes'
import {
  MAX_UPLOAD_BYTES,
  UPLOAD_TYPES,
  holdsSecret,
  uploadToLinear,
  worktreeFile
} from '../../src/main/linear/upload'
import { t } from '../../src/renderer/src/strings/t'

const hooks = vi.hoisted(() => ({ afterRealpath: null as null | (() => Promise<void>) }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...original,
    realpath: async (...args: Parameters<typeof original.realpath>) => {
      const resolved = await original.realpath(...args)
      await hooks.afterRealpath?.()
      return resolved
    }
  }
})

const KEY = 'lin_api_test-1'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

describe('linear upload', () => {
  let root: string
  let worktree: string
  let outside: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'linear-upload-'))
    worktree = join(root, 'tree')
    outside = join(root, 'outside')
    await mkdir(join(worktree, 'shots'), { recursive: true })
    await mkdir(outside)
    await writeFile(join(worktree, 'shots', 'a.png'), PNG)
    await writeFile(join(outside, 'secret.png'), PNG)
  })

  afterEach(async () => {
    hooks.afterRealpath = null
    await rm(root, { recursive: true, force: true })
  })

  const refused = async (path: string, message: string): Promise<void> => {
    await expect(worktreeFile(worktree, path)).rejects.toThrow(message)
  }

  it('a relative and an absolute path inside the worktree pass', async () => {
    for (const path of ['shots/a.png', join(worktree, 'shots', 'a.png')]) {
      const file = await worktreeFile(worktree, path)
      expect(file).toEqual({ bytes: PNG, name: 'a.png', contentType: 'image/png' })
    }
  })

  it('.. anywhere, an absolute path outside, a symlink out, a directory and a FIFO are refused with fileOutside', async () => {
    await symlink(join(outside, 'secret.png'), join(worktree, 'link.png'))
    await symlink(outside, join(worktree, 'dir-link'))
    execFileSync('mkfifo', [join(worktree, 'pipe.png')])
    await mkdir(join(worktree, 'folder.png'))
    for (const path of [
      '../outside/secret.png',
      './shots/../shots/a.png',
      './shots/../../outside/secret.png',
      join(outside, 'secret.png'),
      'link.png',
      'dir-link/secret.png',
      './dir-link/./secret.png',
      'folder.png',
      'pipe.png',
      'missing.png'
    ])
      await refused(path, t('linear.tools.fileOutside', { path }))
  })

  it('a directory swapped for a symlink between the check and the open is refused', async () => {
    await mkdir(join(worktree, 'swap'))
    await writeFile(join(worktree, 'swap', 'b.png'), PNG)
    await writeFile(join(outside, 'b.png'), PNG)
    hooks.afterRealpath = async () => {
      hooks.afterRealpath = null
      await rename(join(worktree, 'swap'), join(worktree, 'swap-old'))
      await symlink(outside, join(worktree, 'swap'))
    }
    await refused('swap/b.png', t('linear.tools.fileOutside', { path: 'swap/b.png' }))
  })

  it('over 10 MB, and a type outside UPLOAD_TYPES, are refused', async () => {
    await writeFile(join(worktree, 'big.png'), Buffer.alloc(MAX_UPLOAD_BYTES + 1))
    await writeFile(join(worktree, 'ok.pdf'), 'x')
    await writeFile(join(worktree, 'notes.txt'), 'x')
    await refused('big.png', t('linear.tools.fileTooLarge', { path: 'big.png' }))
    await refused(
      'notes.txt',
      t('linear.tools.fileType', { path: 'notes.txt', types: UPLOAD_TYPES.join(', ') })
    )
    await worktreeFile(worktree, 'ok.pdf')
  })

  it('holdsSecret knows the key shapes', () => {
    const shapes = [
      'lin_api_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0',
      'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8',
      'github_pat_' + 'a1B2c3D4e5F6g7H8i9J0k1',
      'sk-' + 'a1B2c3D4e5F6g7H8i9J0k1L2',
      'sk-ant-api03-' + 'a1B2c3D4e5F6g7H8i9J0',
      'xai-' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4',
      'xoxb-' + '123456789012-abcdefABCDEF',
      'AKIA' + 'ABCDEFGHIJKLMNOP',
      '-----BEGIN ' + 'RSA PRIVATE KEY-----'
    ]
    for (const shape of shapes) expect(holdsSecret(`token: ${shape}\n`)).toBe(true)
    expect(holdsSecret('# Notes\nsk-learn and the lin_api word, nothing more')).toBe(false)
  })

  it('a .md holding a credential pattern is refused with fileSecret and the message names the file, not the match', async () => {
    const match = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
    await writeFile(join(worktree, 'notes.md'), `# Notes\n${match}\n`)
    await writeFile(join(worktree, 'clean.md'), '# Notes\nnothing\n')
    const failure = await worktreeFile(worktree, 'notes.md').catch((error: Error) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe(t('linear.tools.fileSecret', { path: 'notes.md' }))
    expect((failure as Error).message).not.toContain(match)
    await worktreeFile(worktree, 'clean.md')
  })

  describe('sending', () => {
    let requests: { url: string; init: RequestInit | undefined }[]
    let graphql: (variables: Record<string, unknown>, op: string) => unknown
    let put: (url: string) => Response
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input)
      requests.push({ url, init })
      if (url === 'https://api.linear.app/graphql') {
        const { query, variables } = JSON.parse(String(init?.body)) as {
          query: string
          variables: Record<string, unknown>
        }
        const op = /(?:mutation|query) (\w+)/.exec(query)?.[1] ?? ''
        return Response.json(graphql(variables, op))
      }
      return put(url)
    }
    const slot = (n: number, uploadUrl = `https://store.example/put/${n}`): unknown => ({
      data: {
        fileUpload: {
          uploadFile: {
            uploadUrl,
            assetUrl: `https://uploads.linear.app/acme/${n}/f${n}`,
            headers: [
              { key: 'x-amz-acl', value: 'private' },
              { key: 'Authorization', value: 'must-not-travel' }
            ]
          }
        }
      }
    })
    const client = (signal?: AbortSignal): LinearClient => linearClient(KEY, { fetchImpl, signal })

    beforeEach(() => {
      requests = []
      put = () => new Response('', { status: 200 })
      graphql = (_variables, op) =>
        op === 'FileUpload'
          ? slot(1)
          : {
              data: {
                commentCreate: {
                  comment: { id: 'c1', url: 'https://linear.app/acme/issue/ENG-7#c1' }
                }
              }
            }
    })

    it('the bytes sent are the bytes read, even when the file is replaced afterwards', async () => {
      const path = join(worktree, 'shots', 'a.png')
      const file = await worktreeFile(worktree, path)
      await rm(path)
      await writeFile(path, 'replaced')
      const signal = new AbortController().signal
      await uploadToLinear(client(signal), file, { signal, fetchImpl })
      const sent = requests.find(({ url }) => url.startsWith('https://store'))
      expect(Buffer.from(sent?.init?.body as Uint8Array)).toEqual(PNG)
    })

    it("the PUT goes to the https uploadUrl with Linear's headers and Content-Type, no Authorization, redirect error and the call's signal", async () => {
      const file = await worktreeFile(worktree, 'shots/a.png')
      const signal = new AbortController().signal
      const assetUrl = await uploadToLinear(client(signal), file, { signal, fetchImpl })
      expect(assetUrl).toBe('https://uploads.linear.app/acme/1/f1')
      const sent = requests.find(({ url }) => url === 'https://store.example/put/1')
      expect(sent?.init).toMatchObject({ method: 'PUT', redirect: 'error', signal })
      const headers = new Headers(sent?.init?.headers)
      expect(headers.get('x-amz-acl')).toBe('private')
      expect(headers.get('content-type')).toBe('image/png')
      expect(headers.has('authorization')).toBe(false)
    })

    it('an http uploadUrl is refused', async () => {
      graphql = () => slot(1, 'http://store.example/put/1')
      const file = await worktreeFile(worktree, 'shots/a.png')
      const signal = new AbortController().signal
      await expect(uploadToLinear(client(signal), file, { signal, fetchImpl })).rejects.toThrow()
      expect(requests.some(({ url }) => url.startsWith('http://'))).toBe(false)
    })

    const comment = {
      issue: 'ENG-7',
      body: 'Done',
      files: ['shots/a.png', 'doc.pdf']
    }
    const options = (): { worktree: string; signal: AbortSignal; fetchImpl: typeof fetch } => ({
      worktree,
      signal: new AbortController().signal,
      fetchImpl
    })

    it.each([
      ['./notes.md', Buffer.from('# Notes\nDone\n')],
      ['shots/./a.png', PNG]
    ])('comment uploads a worktree file with dot segments: %s', async (path, bytes) => {
      await writeFile(join(worktree, 'notes.md'), '# Notes\nDone\n')
      await expect(
        addComment(client(), { issue: 'ENG-7', body: 'Done', files: [path] }, options())
      ).resolves.toMatchObject({ id: 'c1' })
      const uploaded = requests.find(({ url }) => url === 'https://store.example/put/1')
      expect(Buffer.from(uploaded?.init?.body as Uint8Array)).toEqual(bytes)
    })

    it('a failed upload posts no comment and names the file', async () => {
      await writeFile(join(worktree, 'doc.pdf'), 'pdf')
      put = (url) => new Response('', { status: url.endsWith('/2') ? 500 : 200 })
      let n = 0
      graphql = (_variables, op) => (op === 'FileUpload' ? slot(++n) : { data: {} })
      const failure = await addComment(client(), comment, options()).catch((e: Error) => e)
      expect((failure as Error).message).toBe(t('linear.tools.uploadFailed', { path: 'doc.pdf' }))
      expect(
        requests.some(({ init }) => String(init?.body ?? '').includes('CommentCreateInput'))
      ).toBe(false)
    })

    it('a bad issue reference with files makes no request', async () => {
      await expect(
        addComment(client(), { ...comment, issue: 'not an issue' }, options())
      ).rejects.toThrow(t('linear.tools.badIssue'))
      expect(requests).toHaveLength(0)
    })

    it('a rejected key during an upload keeps its own message and nothing is posted', async () => {
      await writeFile(join(worktree, 'doc.pdf'), 'pdf')
      graphql = () => ({
        errors: [{ message: 'no', extensions: { code: 'AUTHENTICATION_ERROR' } }]
      })
      await expect(addComment(client(), comment, options())).rejects.toBeInstanceOf(
        LinearKeyRejected
      )
    })

    it('a file that fails its check stops everything before any upload', async () => {
      await expect(
        addComment(
          client(),
          { ...comment, files: ['shots/a.png', '../outside/secret.png'] },
          options()
        )
      ).rejects.toThrow(t('linear.tools.fileOutside', { path: '../outside/secret.png' }))
      expect(requests).toHaveLength(0)
    })

    it('images embed as ![name](assetUrl) and other files as [name](assetUrl), after the body', async () => {
      await writeFile(join(worktree, 'doc.pdf'), 'pdf')
      const assets: Record<string, string> = {}
      graphql = (variables, op) => {
        if (op === 'FileUpload') {
          const name = String(variables.filename)
          return slot(name === 'a.png' ? 1 : 2)
        }
        assets.body = String((variables.input as { body: string }).body)
        return {
          data: { commentCreate: { comment: { id: 'c1', url: 'https://linear.app/x#c1' } } }
        }
      }
      await addComment(client(), comment, options())
      expect(assets.body).toBe(
        'Done\n\n![a.png](https://uploads.linear.app/acme/1/f1)\n[doc.pdf](https://uploads.linear.app/acme/2/f2)'
      )
    })
  })
})
