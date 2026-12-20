import { expect, it } from 'vitest'
import { modelFamily, sessionModelFamily } from '../../src/shared/model-family'

it('names the family from any form of a model id or display name', () => {
  expect(modelFamily('claude-opus-5-5')).toBe('opus')
  expect(modelFamily('Sonnet 5.5')).toBe('sonnet')
  expect(modelFamily('claude-haiku-5-5[1m]')).toBe('haiku')
  expect(modelFamily('Fable 5.2')).toBe('fable')
  expect(modelFamily('claude-3-5-sonnet-latest')).toBe('sonnet')
  expect(modelFamily('opusplan')).toBeNull()
  expect(modelFamily('opus to sonnet')).toBeNull()
  expect(modelFamily('gpt-5')).toBeNull()
  expect(modelFamily('default')).toBeNull()
  expect(modelFamily(null)).toBeNull()
})

it('lets a chosen model decide alone, and reads the display name only for default or none', () => {
  expect(sessionModelFamily({ options: { model: 'opus' }, modelName: 'Sonnet 5.5' })).toBe('opus')
  expect(sessionModelFamily({ options: { model: 'default' }, modelName: 'Sonnet 5.5' })).toBe(
    'sonnet'
  )
  expect(sessionModelFamily({ options: {}, modelName: 'Haiku 5.5' })).toBe('haiku')
  expect(sessionModelFamily({ options: { model: 'opusplan' }, modelName: 'Opus 5.5' })).toBeNull()
  expect(sessionModelFamily({ options: { model: 'mystery' }, modelName: 'Haiku 5.5' })).toBeNull()
  expect(
    sessionModelFamily({ options: { model: 'default' }, modelName: 'Default (recommended)' })
  ).toBeNull()
  expect(sessionModelFamily({ options: {}, modelName: null })).toBeNull()
})
