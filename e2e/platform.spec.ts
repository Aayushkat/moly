import { expect, test } from '@playwright/test'
import { close, launch } from './launch'
import { hostPlatform } from '../tests/test-home'

for (const [forced, expected] of [
  [undefined, 'mac'],
  ['windows', 'windows']
] as const) {
  test(`the window draws for ${expected} with MOLY_RENDERER_PLATFORM=${forced ?? 'unset'}`, async () => {
    test.skip(hostPlatform !== 'mac', 'The unforced case expects the macOS platform.')
    const launched = await launch(async () =>
      forced ? { MOLY_RENDERER_PLATFORM: forced } : undefined
    )
    try {
      await launched.page.waitForLoadState('domcontentloaded')
      const seen = await launched.page.evaluate(() => [
        window.moly.platform,
        document.documentElement.dataset.platform
      ])
      expect(seen).toEqual([expected, expected])
    } finally {
      await close(launched)
    }
  })
}
