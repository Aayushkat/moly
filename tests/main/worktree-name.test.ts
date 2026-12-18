import { describe, expect, it } from 'vitest'
import { WINDOWS_FOLDER_NAME_MAX, worktreeFolderName } from '../../src/main/worktree-name'

const TICKET_BRANCH = `moly/${'eng-5-keep-long-branch-names-short-enough-for-deep-windows-folders'.slice(0, 60)}`

describe('worktreeFolderName', () => {
  it('uses the last branch segment on both systems', () => {
    expect(worktreeFolderName('moly/fix-login', 'mac')).toBe('fix-login')
    expect(worktreeFolderName('moly/fix-login', 'windows')).toBe('fix-login')
  })

  it('caps a long name on windows only', () => {
    const name = TICKET_BRANCH.split('/')[1] ?? ''
    expect(name).toHaveLength(60)
    expect(worktreeFolderName(TICKET_BRANCH, 'windows')).toBe(
      name.slice(0, WINDOWS_FOLDER_NAME_MAX).replace(/-+$/, '')
    )
    expect(worktreeFolderName(TICKET_BRANCH, 'mac')).toBe(name)
  })

  it('replaces characters Windows refuses', () => {
    expect(worktreeFolderName('feature/a<b>|c"d', 'windows')).toBe('a-b--c-d')
    expect(worktreeFolderName('feature/a<b>|c"d', 'mac')).toBe('a<b>|c"d')
  })

  it.each([
    ['x/release.', 'release'],
    ['x/NUL', 'task'],
    ['x/com1.txt', 'task'],
    ['x/---', 'task'],
    ['moly/задача', 'task'],
    [`x/${'a'.repeat(38)}.-z`, 'a'.repeat(38)]
  ])('windows: %s → %s', (branch, folder) => {
    expect(worktreeFolderName(branch, 'windows')).toBe(folder)
  })
})
