import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { tidyKeptStore } from '../../../src/main/skills/tidy-kept'
import { tempRoot } from '../../fixtures/skills'

const PLACE = '{"kind":"all"}'

function setup(): { file: string; store: ReturnType<typeof tidyKeptStore> } {
  const file = join(tempRoot('tidy-kept'), 'data', 'skills-tidy.json')
  return { file, store: tidyKeptStore({ file: () => file, now: () => 1_000 }) }
}

async function saved(file: string, content: unknown): Promise<void> {
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content))
}

it('keeps nothing before the first decision', async () => {
  expect(await setup().store.read()).toEqual({})
})

it('remembers a kept pack with its time and skills across a new store', async () => {
  const { file, store } = setup()
  expect(await store.keep(PLACE, 'claude-mem', ['recall', 'save'])).toEqual({
    [PLACE]: { 'claude-mem': { keptAt: 1_000, skills: ['recall', 'save'] } }
  })
  const reopened = tidyKeptStore({ file: () => file, now: () => 2_000 })
  expect(await reopened.read()).toEqual({
    [PLACE]: { 'claude-mem': { keptAt: 1_000, skills: ['recall', 'save'] } }
  })
})

it('forgets a pack and drops a place left empty', async () => {
  const { store } = setup()
  await store.keep(PLACE, 'a', ['one'])
  await store.keep(PLACE, 'b', ['two'])
  expect(await store.forget(PLACE, 'a')).toEqual({
    [PLACE]: { b: { keptAt: 1_000, skills: ['two'] } }
  })
  expect(await store.forget(PLACE, 'b')).toEqual({})
  expect(await store.read()).toEqual({})
})

it('lands both of two decisions made at once', async () => {
  const { store } = setup()
  await Promise.all([store.keep(PLACE, 'a', []), store.keep('{"kind":"space"}', 'b', [])])
  expect(await store.read()).toEqual({
    [PLACE]: { a: { keptAt: 1_000, skills: [] } },
    '{"kind":"space"}': { b: { keptAt: 1_000, skills: [] } }
  })
})

it.each([
  ['an unreadable file', '{not json'],
  ['an old version', { version: 0, kept: { [PLACE]: { a: { keptAt: 1, skills: [] } } } }],
  ['a file without records', { version: 1 }]
])('reads %s as nothing kept', async (_, content) => {
  const { file, store } = setup()
  await saved(file, content)
  expect(await store.read()).toEqual({})
})

it('drops only the records it cannot read', async () => {
  const { file, store } = setup()
  await saved(file, {
    version: 1,
    kept: {
      [PLACE]: {
        good: { keptAt: 5, skills: ['x'] },
        noTime: { skills: [] },
        badSkills: { keptAt: 5, skills: [1] }
      },
      broken: 'pack'
    }
  })
  expect(await store.read()).toEqual({ [PLACE]: { good: { keptAt: 5, skills: ['x'] } } })
  await store.keep(PLACE, 'next', [])
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
    version: 1,
    kept: { [PLACE]: { good: { keptAt: 5, skills: ['x'] }, next: { keptAt: 1_000, skills: [] } } }
  })
})
