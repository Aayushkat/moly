import { realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { defaultState } from '../src/main/store'
import { t } from '../src/renderer/src/strings/t'
import { askMe, close, launch, openOrchestrator } from './launch'

// The fake planner makes one task per line of the goal, each after the line before; [N] is its
// complexity.
const GOAL = 'HOLD Store notes [8]\nShow notes [5]\nSay hello [2]'

async function seedProject(dir: string): Promise<void> {
  const state = defaultState()
  state.projects.push({
    id: 'project',
    spaceId: state.spaces[0].id,
    name: 'notes-app',
    slug: 'notes-app',
    repoPath: realpathSync(join(dir, 'notes-app')),
    secrets: [],
    overrides: {}
  })
  await mkdir(join(dir, 'user-data'), { recursive: true })
  await writeFile(join(dir, 'user-data', 'state.json'), JSON.stringify(state))
}

// The fake orchestrator agent calls its add_goal tool when told to.
async function giveGoal(page: Page, goal: string): Promise<void> {
  const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
  await composer.fill(`MOLY_TOOL add_goal ${JSON.stringify({ goal })}`)
  await composer.press('Enter')
}

const plan = (page: Page): Locator =>
  page.getByRole('list', { name: t('orchestrator.plan.label', { goal: 'HOLD Store notes [8]' }) })

const rows = (page: Page): Locator => plan(page).getByRole('listitem')

test('in Ask me a goal becomes a plan of several tasks in order that waits for Approve', async () => {
  const launched = await launch(seedProject)
  const { page } = launched
  try {
    await openOrchestrator(page)
    await askMe(page)
    await giveGoal(page, GOAL)

    await expect(rows(page)).toHaveCount(3)
    await expect(page.getByText('Plan ready · 3 tasks')).toBeVisible()
    const row = (title: string): Locator => plan(page).getByRole('listitem', { name: title })
    await expect(rows(page).nth(0)).toHaveAccessibleName('HOLD Store notes')
    await expect(rows(page).nth(1)).toHaveAccessibleName('Show notes')
    await expect(rows(page).nth(2)).toHaveAccessibleName('Say hello')
    await expect(row('HOLD Store notes')).toContainText(t('orchestrator.plan.startsFirst'))
    await expect(row('HOLD Store notes')).toContainText('8/10 · large')
    await expect(row('HOLD Store notes')).toContainText('Opus')
    await expect(row('Show notes')).toContainText('after HOLD Store notes')
    await expect(row('Show notes')).toContainText('5/10 · medium')
    await expect(row('Show notes')).toContainText('Sonnet')
    await expect(row('Say hello')).toContainText('after Show notes')
    await expect(row('Say hello')).toContainText('2/10 · small')
    await expect(row('Say hello')).toContainText('Codex')
    await expect(page.getByRole('list', { name: t('orchestrator.section.working') })).toHaveCount(0)

    await row('Show notes')
      .getByRole('button', { name: t('orchestrator.plan.dropLabel', { title: 'Show notes' }) })
      .click()
    await expect(row('Say hello')).toContainText('after HOLD Store notes')
    await expect(page.getByText('Plan ready · 2 tasks')).toBeVisible()
    await row('Say hello')
      .getByRole('button', { name: t('orchestrator.plan.changeAgent', { title: 'Say hello' }) })
      .click()
    await page.getByRole('menuitemradio', { name: /Opus/ }).click()
    await expect(row('Say hello')).toContainText('Opus')

    await page.getByRole('button', { name: t('orchestrator.plan.approve') }).click()
    await expect(plan(page)).toHaveCount(0)
    const tasks = page
      .getByRole('list', { name: t('orchestrator.section.working') })
      .getByRole('listitem', { name: 'HOLD Store notes [8]', exact: true })
      .getByRole('listitem')
    await expect(tasks).toHaveCount(2)
    await expect(tasks.nth(0)).toHaveAccessibleName('HOLD Store notes')
    await expect(tasks.nth(1)).toHaveAccessibleName('Say hello')
    await expect(tasks.nth(1).getByText(t('orchestrator.word.queued'))).toBeVisible()
    const engine = await page.evaluate(() => window.moly.getOrchestrator('project'))
    expect(engine.goals[0].plainSummary).toEqual({
      line: 'HOLD Store notes [8]',
      details: 'Complete the planned tasks in order.'
    })
    expect(
      engine.tasks.map(({ title, builder, complexity }) => [title, builder, complexity])
    ).toEqual([
      ['HOLD Store notes', { agent: 'claude', model: 'opus', effort: null }, 8],
      ['Say hello', { agent: 'claude', model: 'opus', effort: null }, 2]
    ])
    expect(engine.tasks[1].dependsOn).toEqual([engine.tasks[0].id])
  } finally {
    await close(launched)
  }
})

test('telling the orchestrator what to change in the conversation replans the goal', async () => {
  const launched = await launch(seedProject)
  const { page } = launched
  try {
    await openOrchestrator(page)
    await askMe(page)
    await giveGoal(page, GOAL)
    await expect(rows(page)).toHaveCount(3)
    const { goals } = await page.evaluate(() => window.moly.getOrchestrator('project'))

    await page.getByRole('button', { name: t('orchestrator.plan.change') }).click()
    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    await expect(composer).toBeFocused()
    const changes = 'Store and show notes [7]'
    await composer.fill(`MOLY_TOOL change_plan ${JSON.stringify({ goal: goals[0].id, changes })}`)
    await composer.press('Enter')
    await expect(
      page
        .getByRole('region', { name: t('chat.transcript') })
        .getByText(/tool:change_plan:.*being planned/)
    ).toBeVisible()

    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page).nth(0)).toHaveAccessibleName('Store and show notes')
    await expect(rows(page).nth(0)).toContainText('7/10 · large')
    await expect(page.getByText('Plan ready · 1 task')).toBeVisible()
  } finally {
    await close(launched)
  }
})
