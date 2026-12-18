import { expect, it } from 'vitest'
import { optionForKey } from '../../src/renderer/src/permission-keys'

const press = { metaKey: false, ctrlKey: false, altKey: false, repeat: false }

it('A and D answer once per press, never on a held key repeating', () => {
  expect(optionForKey({ ...press, key: 'a' }, 'allow', 'reject')).toBe('allow')
  expect(optionForKey({ ...press, key: 'd' }, 'allow', 'reject')).toBe('reject')
  expect(optionForKey({ ...press, key: 'a', repeat: true }, 'allow', 'reject')).toBeUndefined()
  expect(optionForKey({ ...press, key: 'd', repeat: true }, 'allow', 'reject')).toBeUndefined()
})

it('the Board answers with Y and N instead', () => {
  const keys = { allow: 'Y', deny: 'N' }
  expect(optionForKey({ ...press, key: 'y' }, 'allow', 'reject', keys)).toBe('allow')
  expect(optionForKey({ ...press, key: 'n' }, 'allow', 'reject', keys)).toBe('reject')
  expect(optionForKey({ ...press, key: 'a' }, 'allow', 'reject', keys)).toBeUndefined()
})
