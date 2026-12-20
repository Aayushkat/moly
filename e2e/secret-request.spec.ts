import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { plural, t, tEnglish } from '../src/renderer/src/strings/t'
import { close, launch, openSpace, seedStartAccount, TURN, waitForAgentStart } from './launch'
import { tool } from './skill-flow-fixture'

const VALUE = 'fixture-requested-secret'
const NAME = 'STRIPE_SECRET_KEY'
// The store writes through a short-lived temporary file beside the real one.
const ATOMIC_TEMPORARY = /^\..+\.tmp$/

async function filesHolding(root: string, text: string, skip: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile() && entry.name !== skip && !ATOMIC_TEMPORARY.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
  const holding = await Promise.all(
    files.map(async (file) => ((await readFile(file, 'latin1')).includes(text) ? [file] : []))
  )
  return holding.flat()
}

test('an agent asks for a secret, the author saves it in the card, and no value leaves the keychain', async () => {
  const launched = await launch((dir) => seedStartAccount(dir))
  const { page, dir } = launched
  const userData = join(dir, 'user-data')
  try {
    const sessionId = await page.evaluate(async () => {
      const picked = await window.moly.pickRepo()
      if (!picked) throw new Error('Missing fixture repository')
      const state = await window.moly.getState()
      const project = await window.moly.addProject({
        repoPath: picked.repoPath,
        spaceId: state.spaces[0].id
      })
      const { session } = await window.moly.createTask({
        projectId: project.id,
        title: 'Payment tests',
        agent: 'claude'
      })
      return session.id
    })
    await openSpace(page, 'Default')
    await waitForAgentStart(page, sessionId)

    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    await composer.fill(
      tool('request_secret', { names: [NAME], purpose: 'Run the payment tests in the sandbox.' })
    )
    await composer.press('Enter')

    const card = page.getByRole('group', {
      name: plural('projectSecrets.card.wants', 1, { agent: 'Claude' }),
      exact: true
    })
    await expect(card).toBeVisible(TURN)
    await expect(card).toContainText('Run the payment tests in the sandbox.')
    const field = card.getByLabel(NAME, { exact: true })
    await expect(field).toHaveAttribute('type', 'password')
    await field.fill(VALUE)
    await card.getByRole('button', { name: t('projectSecrets.save'), exact: true }).click()

    await expect(card).toHaveCount(0)
    await expect(
      page.getByText(plural('projectSecrets.card.saved', 1, { names: NAME }), { exact: true })
    ).toBeVisible()
    await expect(
      page.locator('.title-bar').getByRole('button', { name: t('header.restart'), exact: true })
    ).toBeVisible()
    const transcript = page.getByRole('region', { name: t('chat.transcript') })
    const result = transcript.getByText(/tool:request_secret:/)
    await expect(result).toBeVisible(TURN)
    const said = (await result.textContent()) ?? ''
    expect(JSON.parse(said.slice(said.indexOf('{')))).toEqual({
      secrets: [{ name: NAME, status: 'saved' }],
      message: tEnglish('projectSecrets.request.restart')
    })

    expect(await readFile(join(userData, 'test-secrets.json'), 'utf8')).toContain(VALUE)
    await expect(page.getByText(VALUE)).toHaveCount(0)
    expect(
      await page.evaluate(
        (value) => [...document.querySelectorAll('input')].some((input) => input.value === value),
        VALUE
      )
    ).toBe(false)
    await expect
      .poll(async () =>
        (await page.evaluate(() => window.moly.getState())).projects[0].secrets.map(
          ({ name }) => name
        )
      )
      .toEqual([NAME])
    expect(await filesHolding(userData, VALUE, 'test-secrets.json')).toEqual([])
  } finally {
    await close(launched)
  }
})
