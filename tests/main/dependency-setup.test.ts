import { expect, it } from 'vitest'
import {
  canLinkMain,
  detectedSetupCommand,
  isMissingCommand,
  setupReason
} from '../../src/main/orchestrator/dependency-setup'
import { readSetupCommand } from '../../src/main/orchestrator/project-setup'
import { t } from '../../src/renderer/src/strings/t'

it.each([
  ['package-lock.json', 'npm ci'],
  ['npm-shrinkwrap.json', 'npm ci'],
  ['pnpm-lock.yaml', 'pnpm install --frozen-lockfile'],
  ['yarn.lock', 'yarn install --frozen-lockfile'],
  ['bun.lock', 'bun install'],
  ['bun.lockb', 'bun install'],
  ['uv.lock', 'uv sync']
])('sets up a project with %s by %s', (lockfile, command) => {
  expect(detectedSetupCommand(['README.md', lockfile, 'src'])).toBe(command)
})

it('holds a Yarn 2 project to its lockfile by the flag Yarn 2 names', () => {
  expect(detectedSetupCommand(['yarn.lock', '.yarnrc.yml'])).toBe('yarn install --immutable')
})

it('sets up nothing for a Go module or a project without a lockfile', () => {
  expect(detectedSetupCommand(['go.mod', 'go.sum', 'main.go'])).toBeNull()
  expect(detectedSetupCommand(['package.json', 'README.md'])).toBeNull()
  expect(detectedSetupCommand([])).toBeNull()
})

it('picks one lockfile in a fixed order when a project has several', () => {
  const setup = (...files: string[]): string | null => detectedSetupCommand(files)
  expect(setup('package-lock.json', 'yarn.lock', 'pnpm-lock.yaml')).toBe(
    'pnpm install --frozen-lockfile'
  )
  expect(setup('package-lock.json', 'bun.lockb', 'yarn.lock')).toBe(
    'yarn install --frozen-lockfile'
  )
  expect(setup('package-lock.json', 'bun.lock')).toBe('bun install')
  expect(setup('uv.lock', 'package-lock.json')).toBe('npm ci')
})

it("says plainly when the project's files cannot be read", async () => {
  await expect(readSetupCommand('/no/such/project')).rejects.toThrow(
    t('orchestrator.setup.detectFailed')
  )
})

it('sets up again for a missing or dead folder, a changed lockfile or a link main no longer suits, never for a task with no record and a good folder', () => {
  expect(setupReason({ recorded: 'a', hash: 'a', folderPresent: true, staleLink: true })).toBe(
    'main'
  )
  expect(
    setupReason({ recorded: 'a', hash: 'a', folderPresent: true, staleLink: false })
  ).toBeNull()
  expect(setupReason({ recorded: 'a', hash: 'b', folderPresent: true, staleLink: false })).toBe(
    'lockfile'
  )
  expect(setupReason({ recorded: 'a', hash: 'a', folderPresent: false, staleLink: false })).toBe(
    'folder'
  )
  expect(
    setupReason({ recorded: undefined, hash: 'a', folderPresent: false, staleLink: false })
  ).toBe('folder')
  expect(
    setupReason({ recorded: undefined, hash: 'a', folderPresent: true, staleLink: false })
  ).toBeNull()
})

it("links the main folder's packages only for a JavaScript project without workspaces and the same lockfile", () => {
  const linkable = {
    files: ['package.json', 'package-lock.json'],
    packageJson: { name: 'app' },
    taskLock: 'a',
    mainLock: 'a',
    mainModulesExists: true
  }
  expect(canLinkMain(linkable)).toBe(true)
  expect(canLinkMain({ ...linkable, mainLock: 'b' })).toBe(false)
  expect(canLinkMain({ ...linkable, mainLock: null })).toBe(false)
  expect(canLinkMain({ ...linkable, mainModulesExists: false })).toBe(false)
  expect(canLinkMain({ ...linkable, packageJson: { workspaces: ['packages/*'] } })).toBe(false)
  expect(
    canLinkMain({ ...linkable, files: ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'] })
  ).toBe(false)
  expect(canLinkMain({ ...linkable, packageJson: null })).toBe(false)
  expect(canLinkMain({ ...linkable, files: ['pyproject.toml', 'uv.lock'] })).toBe(false)
})

it.each([
  ['sh: tsc: command not found'],
  ['> tsc --noEmit\n\nsh: 1: tsc: not found'],
  ['/bin/sh: eslint: command not found\nerror Command failed with exit code 127.'],
  ['bash: line 1: tsc: command not found'],
  ['zsh: command not found: vitest'],
  // Written from the documented formats of Git Bash and cmd.exe on Windows.
  [
    "'tsc' is not recognized as an internal or external command,\r\noperable program or batch file.\r\n"
  ],
  ['bash: line 1: tsc: command not found\r\n'],
  ['/usr/bin/bash: line 1: vitest: command not found']
])('takes a run that printed %j as a missing command', (output) => {
  expect(isMissingCommand({ passed: false, code: 1, output })).toBe(true)
})

it('takes exit 127 as a missing command whatever was printed', () => {
  expect(isMissingCommand({ passed: false, code: 127, output: '' })).toBe(true)
})

it.each([
  ['FAIL greet.test.ts > Error: user not found'],
  ['expected "command not found" to equal "ok"'],
  ['    sh: tsc: command not found in fixture'],
  ["expected 'x' is not recognized as an internal or external command, to equal ok"]
])('leaves a failed test that printed %j to the builder', (output) => {
  expect(isMissingCommand({ passed: false, code: 1, output })).toBe(false)
})
