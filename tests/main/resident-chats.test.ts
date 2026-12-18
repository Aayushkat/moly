import { expect, it } from 'vitest'
import { MAX_RESIDENT_CHATS, openChat } from '../../src/main/agents/resident-chats'

it('keeps thirty chats in opening order without mutating the input', () => {
  const order = Array.from({ length: 30 }, (_, i) => String(i))
  expect(MAX_RESIDENT_CHATS).toBe(30)
  const refreshed = openChat(order, '0')
  expect(refreshed.evicted).toEqual([])
  const next = openChat(refreshed.order, '30')
  expect(next.evicted).toEqual(['1'])
  expect(next.order).toHaveLength(30)
  expect(next.order.slice(-2)).toEqual(['0', '30'])
  expect(order[0]).toBe('0')
})
