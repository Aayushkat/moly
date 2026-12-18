import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { isMolyLabSource, readIsMolyLabSource } from '../../src/main/orchestrator/molylab-source'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'moly-source-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it("counts only a package.json whose build.appId is Moly Lab's as its own source", () => {
  const ours: unknown = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8'))
  expect(isMolyLabSource(ours)).toBe(true)
  expect(isMolyLabSource({ build: { appId: 'com.example.app' } })).toBe(false)
  expect(isMolyLabSource({ name: 'molylab' })).toBe(false)
  expect(isMolyLabSource(null)).toBe(false)
})

it("reads the project's package.json, and a project without one is not Moly Lab's", async () => {
  expect(await readIsMolyLabSource(dir)).toBe(false)
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ build: { appId: 'dev.molylab.app' } }))
  expect(await readIsMolyLabSource(dir)).toBe(true)
})

it('says the project could not be read when its package.json cannot be', async () => {
  mkdirSync(join(dir, 'package.json'))
  await expect(readIsMolyLabSource(dir)).rejects.toThrow("Could not read this project's files.")
})
