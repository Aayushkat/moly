import { expect, test } from '@playwright/test'
import { t } from '../src/renderer/src/strings/t'
import { close } from './launch'
import { launchWithSkillFlow, startFlowSession, tool } from './skill-flow-fixture'

test('after a work item finishes, its skills appear in the Skill flows table', async () => {
  const launched = await launchWithSkillFlow()
  const { page } = launched
  try {
    await startFlowSession(page)
    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    await composer.fill(
      [
        tool('start_work', { title: 'Add a dark theme' }),
        tool('work_built', { item: 'W1' }),
        tool('report_check', {
          item: 'W1',
          step: 'alpha',
          fresh: true,
          findings: [
            {
              where: 'src/space.ts:12',
              finding: 'The last space is not saved on close',
              severity: 'major',
              scope: 'item'
            }
          ]
        }),
        tool('report_check', { item: 'W1', step: 'beta', fresh: true, findings: [] }),
        tool('report_fixes', {
          item: 'W1',
          decisions: [{ finding: 'F1', outcome: 'applied', change: 'Saved on close' }]
        })
      ].join('\n')
    )
    await composer.press('Enter')
    await expect
      .poll(async () =>
        page.evaluate(async () => (await window.moly.getState()).sessions[0]?.work?.items[0]?.state)
      )
      .toBe('done')

    await page.getByRole('button', { name: 'Skills', exact: true }).click()
    const panel = page.getByRole('navigation', { name: t('skills.sidebar'), exact: true })
    await panel.getByRole('button', { name: t('skillFlows.title'), exact: true }).click()
    const table = page.getByRole('table').filter({ hasText: t('skillFlows.usage.items') })
    await expect(table.getByRole('row', { name: /^alpha 1 1 100%/ })).toBeVisible()
    await expect(table.getByRole('row', { name: /^beta 1 0/ })).toBeVisible()
  } finally {
    await close(launched)
  }
})
