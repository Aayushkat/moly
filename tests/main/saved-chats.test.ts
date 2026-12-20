import { mkdtemp, readdir, readFile, stat, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SavedChats } from '../../src/main/agents/saved-chats'
import type { ChatItem } from '../../src/shared/types'

let directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'moly-chats-'))
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})
const items: ChatItem[] = [{ kind: 'notice', id: 'n', turnId: null, text: 'Saved' }]

it('queues snapshots per chat, flushes writes and uses private permissions', async () => {
  const chats = new SavedChats(directory)
  const first = chats.save('s', items)
  const last = chats.save('s', [])
  await chats.save('other', items)
  await Promise.all([first, last, chats.flush()])
  expect(await chats.load('s')).toEqual([])
  expect(await chats.load('other')).toEqual(items)
  for (const file of await readdir(directory))
    expect((await stat(join(directory, file))).mode & 0o777).toBe(0o600)
})

it.each(['broken', '[{"kind":"user","id":"x"}]'])(
  'drops and logs corrupt saved data: %s',
  async (data) => {
    const chats = new SavedChats(directory)
    await chats.save('s', items)
    const file = join(directory, (await readdir(directory))[0])
    await writeFile(file, data)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await chats.load('s')).toEqual([])
    expect(log).toHaveBeenCalledWith('Could not read the saved chat.')
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' })
    log.mockRestore()
  }
)

it('queues removal after pending saves', async () => {
  const chats = new SavedChats(directory)
  const saving = chats.save('s', items)
  await chats.remove('s')
  await saving
  expect(await chats.load('s')).toEqual([])
})

it('reports failed writes and allows later writes to recover', async () => {
  const chats = new SavedChats(directory)
  await rm(directory, { recursive: true })
  await writeFile(directory, 'file')
  await expect(chats.save('s', items)).rejects.toThrow('Could not save the chat.')
  await expect(chats.flush()).rejects.toThrow('Could not save the chat.')
  await rm(directory)
  await chats.save('s', items)
  expect(await chats.load('s')).toEqual(items)
})

const tool = {
  kind: 'tool',
  id: 'tool',
  turnId: 'turn',
  title: 'Read',
  toolName: null,
  status: 'completed',
  startedAt: '2026-11-14T10:00:00.000Z',
  content: [{ type: 'content', content: { type: 'text', text: 'ok' } }]
}

it.each([
  [{ ...tool, content: [{ type: 'content' }] }],
  [{ ...tool, content: [{ type: 'content', content: { type: 'image', data: 'x' } }] }],
  [{ ...tool, content: [{ type: 'diff', path: '/a' }] }],
  [{ ...tool, content: [{ type: 'unknown' }] }],
  [{ ...tool, output: 7 }],
  [{ ...tool, media: [{ kind: 'video', url: 'https://foreign.test/a.mp4' }] }],
  [{ kind: 'agent', id: 'a', turnId: 'turn', content: [{ type: 'text' }] }],
  [{ kind: 'agent', id: 'a', turnId: 'turn', content: [{ type: 'resource', resource: {} }] }],
  [{ ...items[0], folderAccess: { service: 'Camera' } }],
  [{ ...items[0], folderAccess: { service: 'SystemPolicyDownloadsFolder', stage: 'allowed' } }]
])('drops a saved chat whose items the renderer could not read: %j', async (item) => {
  const chats = new SavedChats(directory)
  await chats.save('s', items)
  const file = join(directory, (await readdir(directory))[0])
  await writeFile(file, JSON.stringify([item]))
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await chats.load('s')).toEqual([])
  log.mockRestore()
})

it('keeps folder refusal notices at every stage', async () => {
  const chats = new SavedChats(directory)
  const saved: ChatItem[] = [
    {
      kind: 'notice',
      id: 'n',
      turnId: null,
      text: 'Saved',
      folderAccess: { service: 'SystemPolicyDownloadsFolder' }
    },
    {
      kind: 'notice',
      id: 'm',
      turnId: null,
      text: 'Asked again',
      folderAccess: { service: 'SystemPolicyDesktopFolder', stage: 'askedAgain' }
    }
  ]
  await chats.save('s', saved)
  expect(await chats.load('s')).toEqual(saved)
})

it('keeps a well-formed tool item', async () => {
  const chats = new SavedChats(directory)
  const saved = [
    {
      ...tool,
      content: [...tool.content, { type: 'diff', path: '/a', newText: 'b' }],
      output: 'out',
      media: [{ kind: 'video', url: 'https://cdn.higgsfield.ai/a.mp4' }]
    }
  ]
  await chats.save('s', saved as unknown as ChatItem[])
  expect(await chats.load('s')).toEqual(saved)
})

it.each([
  undefined,
  null,
  'command',
  [1, false],
  {
    server: 'molylab',
    tool: 'read_session',
    arguments: { session: 'worker', count: 3 }
  }
])('keeps tool input across restart, including legacy rows without input: %j', async (input) => {
  const saved = [{ ...tool, ...(input === undefined ? {} : { input }) }]
  await new SavedChats(directory).save('s', saved as ChatItem[])
  expect(await new SavedChats(directory).load('s')).toEqual(saved)
})

it('keeps reply timing in the session chat across restart and removes it with that chat', async () => {
  const saved: ChatItem[] = [
    {
      kind: 'agent',
      id: 'a',
      turnId: 't',
      content: [{ type: 'text', text: 'reply' }],
      createdAt: '2026-11-15T10:32:00.000Z',
      durationMs: 72_000
    },
    { kind: 'agent', id: 'old', turnId: 'old', content: [{ type: 'text', text: 'legacy' }] }
  ]
  await new SavedChats(directory).save('session', saved)
  const reopened = new SavedChats(directory)
  expect(await reopened.load('session')).toEqual(saved)
  expect(await readdir(directory)).toHaveLength(1)
  await reopened.remove('session')
  expect(await reopened.load('session')).toEqual([])
  expect(await readdir(directory)).toEqual([])
})

const replyWith = (extra: object): ChatItem =>
  ({
    kind: 'agent',
    id: 'a',
    turnId: 't',
    content: [{ type: 'text', text: 'hi' }],
    ...extra
  }) as ChatItem

it('keeps the agent message id of replies and thoughts across restart', async () => {
  const saved: ChatItem[] = [
    replyWith({ messageId: 'msg-1' }),
    replyWith({ kind: 'thought', id: 'b', messageId: 'msg-2' })
  ]
  await new SavedChats(directory).save('with-ids', saved)
  expect(await new SavedChats(directory).load('with-ids')).toEqual(saved)
})

it.each(['', 7])('refuses a reply whose message id is %j', async (messageId) => {
  await new SavedChats(directory).save('bad', [replyWith({ messageId })])
  expect(await new SavedChats(directory).load('bad')).toEqual([])
})

it('refuses a message id on a prompt', async () => {
  const prompt = {
    kind: 'user',
    id: 'u',
    turnId: 't',
    content: [],
    messageId: 'x'
  } as unknown as ChatItem
  await new SavedChats(directory).save('user', [prompt])
  expect(await new SavedChats(directory).load('user')).toEqual([])
})

it('follows saves and removals in the conversation index without failing on its errors', async () => {
  const replace = vi.fn<(id: string, saved: readonly ChatItem[]) => void>(() => {
    throw new Error('disk full')
  })
  const remove = vi.fn<(id: string) => void>()
  const chats = new SavedChats(directory, { replace, remove })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await chats.savedAt('s')).toBeNull()
  await chats.save('s', items)
  expect(replace).toHaveBeenCalledWith('s', items)
  expect(log).toHaveBeenCalledWith('Updating the conversation index failed', 'disk full')
  expect(await chats.savedAt('s')).toBeGreaterThan(0)
  await chats.remove('s')
  expect(remove).toHaveBeenCalledWith('s')
  log.mockRestore()
})

it('reads a corrupt chat as null and leaves the file in place', async () => {
  const chats = new SavedChats(directory)
  await chats.save('s', items)
  const file = join(directory, (await readdir(directory))[0])
  await writeFile(file, 'broken')
  expect(await chats.read('s')).toBeNull()
  expect(await readFile(file, 'utf8')).toBe('broken')
  expect(await chats.read('missing')).toEqual([])
})
