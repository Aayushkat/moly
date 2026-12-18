import { expect, it } from 'vitest'
import { installedApp } from '../../src/main/self-update/app-bundle'

it('finds the app bundle from the executable', () => {
  expect(installedApp('/Applications/Moly Lab.app/Contents/MacOS/Moly Lab')).toBe(
    '/Applications/Moly Lab.app'
  )
})
