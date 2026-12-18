import { expect, it } from 'vitest'
import { MAX_TITLE_CHARS, replyGoal } from '../../src/shared/orchestrator/goal-text'

it('titles a reply by its first plain line, past code and markdown marks, and keeps the rest', () => {
  expect(replyGoal('```ts\nx\n```\n\n## **Add** the `hello` command\nThen print it.')).toEqual({
    title: 'Add the hello command',
    details: '```ts\nx\n```\n\nThen print it.'
  })
  expect(replyGoal('Add search')).toEqual({ title: 'Add search', details: '' })
})

it('keeps the whole reply as details when its first line is cut short or there is none', () => {
  const long = 'word '.repeat(40).trim()
  const cut = replyGoal(`${long}\nMore.`)
  expect(Array.from(cut.title)).toHaveLength(MAX_TITLE_CHARS)
  expect(cut.details).toBe(`${long}\nMore.`)
  expect(replyGoal('```\nonly code\n```')).toEqual({ title: '', details: '```\nonly code\n```' })
})
