import { expect, it } from 'vitest'
import {
  byteRange,
  mediaAddress,
  mediaContentType,
  mediaFileName,
  mediaToEvict,
  parseMediaAddress
} from '../../src/main/higgsfield/media'
import {
  finishedHiggsfieldMedia,
  finishedHiggsfieldResults,
  higgsfieldToolMedia,
  isHiggsfieldMedia
} from '../../src/shared/higgsfield'

const done = (fields: Record<string, unknown>): Record<string, unknown> => ({
  status: 'completed',
  ...fields
})

it('recognizes each finished kind by its declared type or file name', () => {
  expect(
    finishedHiggsfieldMedia([
      {
        jobs: [
          done({ type: 'image', result_url: 'https://cdn.higgsfield.ai/a' }),
          done({ media_type: 'video', result_url: 'https://cdn.higgsfield.ai/b.mp4' }),
          done({ results: { raw: { url: 'https://d8j0ntlcm91z4.cloudfront.net/c.mp3' } } }),
          {
            status: 'succeeded',
            generations: [done({ result_url: 'https://cdn.higgsfield.ai/d.webm' })]
          }
        ]
      }
    ])
  ).toEqual([
    { kind: 'image', url: 'https://cdn.higgsfield.ai/a' },
    { kind: 'video', url: 'https://cdn.higgsfield.ai/b.mp4' },
    { kind: 'audio', url: 'https://d8j0ntlcm91z4.cloudfront.net/c.mp3' },
    { kind: 'video', url: 'https://cdn.higgsfield.ai/d.webm' }
  ])
})

it('takes the raw file of a video whose result address is its still preview', () => {
  expect(
    finishedHiggsfieldMedia([
      done({
        type: 'video',
        result_url: 'https://cdn.higgsfield.ai/still.png',
        results: { raw: { url: 'https://cdn.higgsfield.ai/clip.mp4' } }
      }),
      done({ type: 'audio', result_url: 'https://cdn.higgsfield.ai/cover.jpg' })
    ])
  ).toEqual([{ kind: 'video', url: 'https://cdn.higgsfield.ai/clip.mp4' }])
})

it('skips unfinished results, unknown files and foreign hosts', () => {
  expect(
    finishedHiggsfieldMedia([
      [
        { status: 'in_progress', type: 'video', result_url: 'https://cdn.higgsfield.ai/a.mp4' },
        done({ result_url: 'https://cdn.higgsfield.ai/a.zip' }),
        done({ type: 'video', result_url: 'https://foreign.test/a.mp4' }),
        done({ type: 'audio', result_url: 'http://cdn.higgsfield.ai/a.mp3' })
      ]
    ])
  ).toEqual([])
})

it('finds results a reported tool call carries in its text or only in structuredContent', () => {
  const clip = { kind: 'video', url: 'https://cdn.higgsfield.ai/clip.mp4' }
  const jobs = { jobs: [done({ type: 'video', result_url: clip.url })] }
  const summary = { type: 'text', text: '1 job finished' }
  const json = { type: 'text', text: JSON.stringify(jobs) }
  for (const [name, rawOutput] of [
    ['mcp__molylab__jobs_wait', [json]],
    ['mcp__molylab__show_generation_by_ids', JSON.stringify(jobs)],
    [
      'mcp.molylab.jobs_wait',
      { result: { content: [summary], structuredContent: jobs }, error: null }
    ],
    ['jobs_wait', { content: [summary], structuredContent: jobs }]
  ] as const)
    expect(higgsfieldToolMedia(name, rawOutput)).toEqual([clip])
})

it('finds results in the whole result of a forwarded call, structuredContent included', () => {
  const clip = { kind: 'video', url: 'https://cdn.higgsfield.ai/clip.mp4' }
  const jobs = { jobs: [done({ type: 'video', result_url: clip.url })] }
  const summary = { type: 'text' as const, text: '1 job finished' }
  const json = { type: 'text' as const, text: JSON.stringify(jobs) }
  expect(
    finishedHiggsfieldResults('jobs_wait', { content: [summary], structuredContent: jobs })
  ).toEqual([clip])
  expect(finishedHiggsfieldResults('show_generation_by_ids', { content: [json] })).toEqual([clip])
  expect(finishedHiggsfieldResults('jobs_wait', { content: [json], isError: true })).toEqual([])
  expect(finishedHiggsfieldResults('generate_video', { content: [json] })).toEqual([])
})

it('finds no results in other tools or failed calls', () => {
  const jobs = { jobs: [done({ type: 'video', result_url: 'https://cdn.higgsfield.ai/a.mp4' })] }
  const text = [{ type: 'text', text: JSON.stringify(jobs) }]
  expect(higgsfieldToolMedia('Bash', text)).toEqual([])
  expect(higgsfieldToolMedia('mcp__other__jobs_wait', text)).toEqual([])
  expect(higgsfieldToolMedia('generate_video', { structuredContent: jobs })).toEqual([])
  expect(higgsfieldToolMedia('jobs_wait', { content: text, isError: true })).toEqual([])
  expect(
    higgsfieldToolMedia('jobs_wait', { result: { content: text }, error: { message: 'failed' } })
  ).toEqual([])
})

it('accepts only media on a Higgsfield host as a request', () => {
  expect(isHiggsfieldMedia({ kind: 'video', url: 'https://cdn.higgsfield.ai/a.mp4' })).toBe(true)
  for (const value of [
    { kind: 'video', url: 'https://foreign.test/a.mp4' },
    { kind: 'file', url: 'https://cdn.higgsfield.ai/a.mp4' },
    { kind: 'video' },
    null
  ])
    expect(isHiggsfieldMedia(value)).toBe(false)
})

it('names the kept file by its address, with an extension of its kind', () => {
  const name = mediaFileName({ kind: 'video', url: 'https://cdn.higgsfield.ai/a.MOV' })
  expect(name).toMatch(/^[0-9a-f]{32}\.mov$/)
  expect(mediaFileName({ kind: 'video', url: 'https://cdn.higgsfield.ai/a.MOV' })).toBe(name)
  expect(mediaFileName({ kind: 'audio', url: 'https://cdn.higgsfield.ai/a' })).toMatch(/\.mp3$/)
  expect(mediaFileName({ kind: 'image', url: 'https://cdn.higgsfield.ai/a.exe' })).toMatch(/\.png$/)
  expect(mediaContentType(name)).toBe('video/quicktime')
  expect(mediaContentType('../state.json')).toBeNull()
  expect(mediaContentType(`${'a'.repeat(32)}.constructor`)).toBeNull()
})

it('reads back only well-formed local addresses', () => {
  const file = `${'a'.repeat(32)}.mp4`
  expect(parseMediaAddress(mediaAddress('session-1', file))).toEqual({
    sessionId: 'session-1',
    file
  })
  for (const raw of [
    `moly-media://media/session-1/${file}/x`,
    `moly-media://media/../${file}`,
    `moly-media://media/session-1/${'a'.repeat(32)}.json`,
    `moly-media://other/session-1/${file}`,
    `moly-media://media/session-1/${file}?x=1`,
    `https://media/session-1/${file}`
  ])
    expect(parseMediaAddress(raw)).toBeNull()
})

it('reads the single byte range a media element asks for', () => {
  expect(byteRange(null, 100)).toBeNull()
  expect(byteRange('bytes=0-', 100)).toEqual({ start: 0, end: 99 })
  expect(byteRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 })
  expect(byteRange('bytes=90-200', 100)).toEqual({ start: 90, end: 99 })
  expect(byteRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
  expect(byteRange('bytes=100-', 100)).toBe('unsatisfiable')
  expect(byteRange('bytes=5-4', 100)).toBe('unsatisfiable')
  expect(byteRange('bytes=0-1,5-6', 100)).toBeNull()
  expect(byteRange('items=0-1', 100)).toBeNull()
})

it('evicts the oldest files beyond the budget and never the one just kept', () => {
  const files = [
    { path: 'new', size: 60, modifiedMs: 3 },
    { path: 'old', size: 30, modifiedMs: 1 },
    { path: 'mid', size: 30, modifiedMs: 2 }
  ]
  expect(mediaToEvict(files, 100, 'new')).toEqual(['old'])
  expect(mediaToEvict(files, 60, 'new')).toEqual(['old', 'mid'])
  expect(mediaToEvict(files, 10, 'new')).toEqual(['old', 'mid'])
  expect(mediaToEvict(files, 200, 'new')).toEqual([])
})
