import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'))
}

it('pins every dependency to the version in the lockfile and saves new ones exactly', () => {
  const manifest = readJson('package.json') as Record<string, Record<string, string>>
  const lock = readJson('package-lock.json') as { packages: Record<string, { version: string }> }
  const declared = { ...manifest['dependencies'], ...manifest['devDependencies'] }
  const locked = Object.fromEntries(
    Object.keys(declared).map((name) => [name, lock.packages[`node_modules/${name}`]?.version])
  )
  expect(declared).toEqual(locked)
  expect(readFileSync(new URL('../.npmrc', import.meta.url), 'utf8').split('\n')).toContain(
    'save-exact=true'
  )
})
