import { expect, it } from 'vitest'
import {
  markWordStarts,
  searchWords,
  startsEveryWord
} from '../../src/renderer/src/word-start-match'

const matches = (text: string, query: string): boolean => startsEveryWord(text, searchWords(query))

it('a word has to start a word of the text, not sit inside one', () => {
  expect(matches('AI Elements', 'ai')).toBe(true)
  expect(matches('Email', 'ai')).toBe(false)
  expect(matches('Fix the dashboard', 'board')).toBe(false)
  expect(matches('Fix the dashboard', 'dash')).toBe(true)
  expect(matches('fix-login_bug', 'bug')).toBe(true)
})

it('ignores case and needs every typed word', () => {
  expect(matches('Fix Login redirect', 'LOGIN fix')).toBe(true)
  expect(matches('Fix Login redirect', 'login billing')).toBe(false)
})

it('ignores punctuation around a typed word', () => {
  expect(matches('Is it secure?', '"secure?"')).toBe(true)
  expect(matches('Parse (legal) text', '(legal)')).toBe(true)
  expect(matches('Ticket 42 fix', '#42')).toBe(true)
})

it('matches no text without words', () => {
  expect(searchWords('  ?! ')).toEqual([])
  expect(matches('anything', '  ?! ')).toBe(false)
})

it('lets every position start a word in scripts written without spaces', () => {
  expect(matches('修复登录问题', '登录')).toBe(true)
  expect(matches('ログイン修正', '修正')).toBe(true)
  expect(matches('Fix 登录', '登')).toBe(true)
  expect(matches('ทดสอบระบบ', 'ระบบ')).toBe(true)
})

it('treats accented and digit characters as word characters', () => {
  expect(matches('Über cool', 'über')).toBe(true)
  expect(matches('Plan B2B', '2b')).toBe(false)
  expect(matches('Ticket 42 fix', '42')).toBe(true)
})

it('marks only the word starts, in the original case', () => {
  expect(markWordStarts('AI Email assistant', searchWords('ai'))).toEqual([
    { text: 'AI', match: true },
    { text: ' Email assistant', match: false }
  ])
  expect(markWordStarts('Fix login', searchWords('fix log'))).toEqual([
    { text: 'Fix', match: true },
    { text: ' ', match: false },
    { text: 'log', match: true },
    { text: 'in', match: false }
  ])
  expect(markWordStarts('Plain', [])).toEqual([{ text: 'Plain', match: false }])
})

it('marks a word in scripts written without spaces', () => {
  expect(markWordStarts('メール送信の再試行', searchWords('再試行'))).toEqual([
    { text: 'メール送信の', match: false },
    { text: '再試行', match: true }
  ])
})
