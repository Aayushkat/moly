import { expect, it } from 'vitest'
import { startRefusal } from '../../src/main/start-refusal'
import { t } from '../../src/renderer/src/strings/t'

it('refuses an unsupported system without a link', () => {
  expect(startRefusal({ supported: false, gitBashMissing: false })).toEqual({
    message: t('errors.start.unsupportedSystem'),
    link: null
  })
})

it('refuses a start without Git for Windows and links its download page', () => {
  expect(startRefusal({ supported: true, gitBashMissing: true })).toEqual({
    message: t('errors.start.gitForWindowsMissing'),
    link: { label: t('errors.start.getGit'), url: 'https://git-scm.com/download/win' }
  })
})

it('starts on a supported system with Git Bash found or not needed', () => {
  expect(startRefusal({ supported: true, gitBashMissing: false })).toBeNull()
})
