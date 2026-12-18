import { realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { hashSkillFolder } from '../src/main/skills/content-hash'
import { writeLibraryIndex } from '../src/main/skills/library-index'
import { addProject } from '../src/main/spaces'
import { defaultState } from '../src/main/store'
import { plural, t } from '../src/renderer/src/strings/t'
import { newOrchestrator, type OrchestratorState } from '../src/shared/orchestrator/state'
import type { AppState, Project } from '../src/shared/types'
import { makeClaudeBase, makeCodexBase } from '../tests/fixtures/config-fixtures'
import { fixtureGitEnv, runGit } from '../tests/fixtures/git'
import { launch, openSpace, seedOrchestrator, seedStartAccount, type Launched } from './launch'
import { fixtureBin, fixturePath } from './host'

export const tool = (name: string, args: object): string =>
  `MOLY_TOOL ${name} ${JSON.stringify(args)}`

// An app whose new sessions get a skill flow of two skills, alpha then beta; gamma is only in the library.
// seed adds to the saved state before the app starts.
export function launchWithSkillFlow(
  seed?: (dir: string, state: AppState) => Promise<void>
): Promise<Launched> {
  return launch(async (dir) => {
    const library = join(dir, 'moly', 'skills')
    const skills: Record<string, Parameters<typeof writeLibraryIndex>[1]['skills'][string]> = {}
    for (const name of ['alpha', 'beta', 'gamma']) {
      await mkdir(join(library, name), { recursive: true })
      await writeFile(
        join(library, name, 'SKILL.md'),
        `---\nname: ${name}\ndescription: ${name} check\n---\nBody`
      )
      skills[name] = {
        source: { kind: 'folder', path: `/source/${name}` },
        hash: await hashSkillFolder(join(library, name)),
        tags: [],
        addedAt: '2026-11-16'
      }
    }
    await writeLibraryIndex(library, {
      version: 1,
      skills,
      skillFlows: [{ id: 'flow', name: 'Build flow', skills: ['alpha', 'beta'] }]
    })
    const state = defaultState()
    state.settings.newSessionSkillFlowId = 'flow'
    await seed?.(dir, state)
    await seedStartAccount(dir, state)
    return {
      MOLY_HOME: join(dir, 'moly'),
      MOLY_CLAUDE_BASE: makeClaudeBase(dir),
      MOLY_CODEX_BASE: makeCodexBase(dir),
      MOLY_RESOLVING_SHELL_ENV: '1',
      PATH: fixturePath([fixtureBin()])
    }
  })
}

// The skill flow app with notes-app added to the space and an orchestrator for it. files, such as
// the fake agent's fake-replies.json, are committed to notes-app first; setUp shapes the saved
// orchestrator, the project and the rest of the saved state, given main's tip.
export function launchOrchestrated(
  files: Record<string, string>,
  setUp: (
    orchestrator: OrchestratorState,
    mainTip: string,
    project: Project,
    state: AppState
  ) => void
): Promise<Launched> {
  return launchWithSkillFlow(async (dir, state) => {
    const repo = join(dir, 'notes-app')
    const env = fixtureGitEnv(dir)
    for (const [name, content] of Object.entries(files)) await writeFile(join(repo, name), content)
    await runGit(env, repo, 'add', '.')
    await runGit(env, repo, 'commit', '-qm', 'Fixture files')
    const space = state.spaces[0]
    space.identity.commitName = 'Fixture'
    space.identity.commitEmail = 'fixture@users.noreply.github.com'
    const project = addProject(state, realpathSync(repo), space.id)
    const orchestrator = newOrchestrator(project.id, [])
    setUp(orchestrator, await runGit(env, repo, 'rev-parse', 'HEAD'), project, state)
    await seedOrchestrator(dir, orchestrator)
  })
}

// Adds the fixture repository and starts a session with the space's skill flow; opens it.
export async function startFlowSession(page: Page): Promise<void> {
  const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
  await page.evaluate(async () => {
    const picked = await window.moly.pickRepo()
    if (!picked) throw new Error('Missing fixture repository')
    const current = await window.moly.getState()
    const project = await window.moly.addProject({
      repoPath: picked.repoPath,
      spaceId: current.spaces[0].id
    })
    // Left to merge on its own, the session's branch can land mid-test and end the flow early.
    await window.moly.updateProjectOverrides(project.id, { localMerge: 'ask' })
  })
  await openSpace(page, 'Default')
  await sidebar
    .getByRole('button', { name: t('sidebar.addTask', { project: 'notes-app' }), exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: t('newTask.title') })
  await expect(
    dialog.getByRole('button', { name: t('skillFlows.forSession'), exact: true })
  ).toContainText('Build flow')
  await expect(dialog).toContainText(
    plural('newTask.presetOff', 2, { skills: 'alpha, beta', space: t('config.baseLabel') })
  )
  await dialog.getByLabel(t('newTask.titleLabel')).fill('Flow session')
  await dialog.getByRole('button', { name: t('newTask.create') }).click()
  await expect
    .poll(
      async () => (await page.evaluate(() => window.moly.getState())).sessions[0]?.skillFlow?.skills
    )
    .toEqual(['alpha', 'beta'])
}
