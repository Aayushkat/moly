import { expect, it } from 'vitest'
import { thoughtHeadline } from '../../src/renderer/src/thought-headline'

it.each([
  [
    '**Planning the upload retry**\n\nI need to look at how the step reports progress…',
    'Planning the upload retry'
  ],
  ['# Planning\n\nSome text.\n\n## Checking the cache\n\nMore text.', 'Checking the cache'],
  ['```ts\nconst attempt = 0\n```\n\nChecking the reload path.', 'Checking the reload path.'],
  ['**Inspecting `live-activity.ts`**\n\nText.', 'Inspecting live-activity.ts'],
  ['## Checking `useUpload`\n\nText.', 'Checking useUpload'],
  ['**Reading the uplo', undefined],
  ['## Checking **half', 'Checking'],
  ['~~~\n## Fake\n~~~\nText.', 'Text.'],
  ['~~~\n## Fake', undefined],
  ['````md\n```\n## Fake\n```\n````\nChecking the reload path.', 'Checking the reload path.'],
  ["```\nconst s = '```'\n## Fake\n```\nText.", 'Text.'],
  ['Use ``` to start a block. Then more.', 'Then more.'],
  ['Intro sentence.\n\n```ts\nconst x', 'Intro sentence.'],
  ['Checking `useUpload` and the **retry** path.', 'Checking useUpload and the retry path.']
])('heads the thought %j as %j', (text, headline) => {
  expect(thoughtHeadline(text)).toBe(headline)
})
