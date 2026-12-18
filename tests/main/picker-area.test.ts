import { describe, expect, it } from 'vitest'
import { summarizeArea } from '../../src/main/preview/picker/page/area'

describe('picker-area', () => {
  it('counts signatures, most frequent first, keeping first-seen order for ties', () => {
    const signatures = ['li.item', 'li.item', 'button.primary', 'li.item', 'h2']
    expect(summarizeArea(signatures, 8)).toEqual(['li.item ×3', 'button.primary', 'h2'])
    expect(summarizeArea(signatures, 2)).toEqual(['li.item ×3', 'button.primary'])
  })
})
