import { chmod, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { readSlashCommandImages, slashCommandImages } from '../../src/main/agents/slash-images'
import { t } from '../../src/renderer/src/strings/t'

const roots: string[] = []
const id = '11111111-1111-4111-8111-111111111111'
const image = {
  type: 'image',
  source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' }
}
const png = { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' }
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

it('reads only images in the meta record following a slash command', async () => {
  const home = await mkdtemp(join(tmpdir(), 'moly-slash-'))
  roots.push(home)
  const folder = join(home, 'projects', '-tmp-x')
  await mkdir(folder, { recursive: true })
  const records = [
    {
      type: 'user',
      uuid: 'U1',
      parentUuid: 'P0',
      message: {
        role: 'user',
        content:
          '<command-message>shapeprobe</command-message>\n<command-name>/shapeprobe</command-name>'
      }
    },
    {
      type: 'user',
      isMeta: true,
      uuid: 'U2',
      parentUuid: 'U1',
      message: {
        role: 'user',
        content: [image, { type: 'text', text: 'Reply with exactly one line ...\n' }]
      }
    },
    {
      type: 'user',
      uuid: 'P1',
      message: { role: 'user', content: [image, { type: 'text', text: 'plain prompt' }] }
    },
    {
      type: 'user',
      isMeta: true,
      uuid: 'P2',
      parentUuid: 'P1',
      message: { role: 'user', content: [image] }
    }
  ]
  await writeFile(
    join(folder, `${id}.jsonl`),
    records.map((record) => JSON.stringify(record)).join('\n')
  )
  expect(await readSlashCommandImages(home, id)).toEqual(new Map([['U1', [png]]]))
})

it('reads the conversation log from the history location without listing other roots', async () => {
  const home = await mkdtemp(join(tmpdir(), 'moly-slash-'))
  roots.push(home)
  const folder = join(home, 'projects', '-tmp-x')
  await mkdir(folder, { recursive: true })
  await writeFile(
    join(folder, `${id}.jsonl`),
    [
      { type: 'user', uuid: 'U1', message: { content: '<command-name>/probe</command-name>' } },
      { type: 'user', isMeta: true, parentUuid: 'U1', message: { content: [image] } }
    ]
      .map((record) => JSON.stringify(record))
      .join('\n')
  )
  await mkdir(join(home, 'telemetry'), { mode: 0o000 })
  expect(await readSlashCommandImages(home, id)).toEqual(new Map([['U1', [png]]]))
  await chmod(join(home, 'telemetry'), 0o700)
})

it('returns an empty map for a missing log', async () => {
  const home = await mkdtemp(join(tmpdir(), 'moly-slash-'))
  roots.push(home)
  expect(await readSlashCommandImages(home, id)).toEqual(new Map())
})

it('an unreadable log names the file it could not read, not a failed removal', async () => {
  const home = await mkdtemp(join(tmpdir(), 'moly-slash-'))
  roots.push(home)
  const folder = join(home, 'projects', '-tmp-x')
  await mkdir(folder, { recursive: true })
  const log = join(folder, `${id}.jsonl`)
  await writeFile(log, '')
  await chmod(log, 0o000)
  await expect(readSlashCommandImages(home, id)).rejects.toThrow(
    t('errors.fileFailed', { path: log, code: 'EACCES' })
  )
})

it('accepts text block markers and ignores malformed records and unsupported sources', async () => {
  const log = [
    '{command-name',
    JSON.stringify({
      type: 'user',
      uuid: 'U1',
      message: { content: [{ type: 'text', text: '<command-name>/shapeprobe</command-name>' }] }
    }),
    JSON.stringify({
      type: 'user',
      isMeta: true,
      parentUuid: 'U1',
      message: {
        content: [
          image,
          { type: 'image', source: { type: 'url', data: 'ignored', media_type: 'image/png' } },
          {
            type: 'image',
            source: { type: 'base64', data: 'ignored', media_type: 'image/svg+xml' }
          }
        ]
      }
    })
  ].join('\n')
  expect(await slashCommandImages(log.split('\n'))).toEqual(new Map([['U1', [png]]]))
})
