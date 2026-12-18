import { expect, it } from 'vitest'
import { latestSentence, shorten } from '../../src/shared/latest-sentence'
import { t } from '../../src/renderer/src/strings/t'

it('uses the latest plain statement without code or a closing offer', () => {
  expect(latestSentence('First. **Checking the result.** Want more?\n```sh\nsecret\n```')).toBe(
    'Checking the result.'
  )
})

it('shortens at word boundaries, normalizes whitespace and preserves code points', () => {
  const ellipsis = t('notifications.ellipsis')
  expect(shorten('  one\n two  ', 7)).toBe('one two')
  expect(shorten('one two three', 10)).toBe(`one two${ellipsis}`)
  expect(shorten('😀😀😀😀😀', 4)).toBe(`😀😀😀${ellipsis}`)
  expect(shorten('😀😀 next word', 6)).toBe(`😀😀${ellipsis}`)
})
