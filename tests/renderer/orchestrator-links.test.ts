import { describe, expect, it } from 'vitest'
import { pastedTicket, taskSpans } from '../../src/renderer/src/orchestrator-links'

describe('pastedTicket', () => {
  it.each([
    ['ENG-212', 'ENG-212'],
    ['  ENG-7\n', 'ENG-7'],
    ['https://linear.app/acme/issue/ENG-303/export-a-chat-as-markdown', 'ENG-303'],
    ['https://linear.app/acme/issue/eng-304', 'ENG-304']
  ])('reads %j as ticket %s', (draft, key) => {
    expect(pastedTicket(draft)).toBe(key)
  })

  it.each([
    '',
    'Fix the blank preview after sleep',
    'Take ENG-212 first',
    'ENG-212 ENG-213',
    'https://linear.app/acme/project/board-charts',
    'https://acme.atlassian.net/browse/SHOP-41',
    'https://github.com/acme/notes/issues/12',
    'https://example.com/ENG-212',
    'A-1',
    'gpt-4',
    'utf-8',
    'covid-19'
  ])('leaves %j as words', (draft) => {
    expect(pastedTicket(draft)).toBeNull()
  })
})

describe('taskSpans', () => {
  const tasks = [
    { id: 'store', title: 'Run state store' },
    { id: 'page', title: 'Orchestrator page' },
    { id: 'page-copy', title: 'Orchestrator page copy' },
    { id: 'blank', title: '  ' }
  ]

  it('splits the text around every task title it holds', () => {
    expect(taskSpans('Run state store is in main; Orchestrator page waits.', tasks)).toEqual([
      { taskId: 'store', title: 'Run state store' },
      ' is in main; ',
      { taskId: 'page', title: 'Orchestrator page' },
      ' waits.'
    ])
  })

  it('prefers the longer title and links only whole words', () => {
    expect(taskSpans('Orchestrator page copy, not Run state stores.', tasks)).toEqual([
      { taskId: 'page-copy', title: 'Orchestrator page copy' },
      ', not Run state stores.'
    ])
  })

  it('links the same title each time it appears, and the first of two tasks sharing it', () => {
    const twins = [...tasks, { id: 'store-again', title: 'Run state store' }]
    expect(taskSpans('Run state store, then Run state store', twins)).toEqual([
      { taskId: 'store', title: 'Run state store' },
      ', then ',
      { taskId: 'store', title: 'Run state store' }
    ])
  })

  it('returns the text as it is when no title is in it', () => {
    expect(taskSpans('Nothing to link', tasks)).toEqual(['Nothing to link'])
    expect(taskSpans('', tasks)).toEqual([])
  })
})
