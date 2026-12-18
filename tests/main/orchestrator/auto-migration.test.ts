import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { newOrchestrator } from '../../../src/shared/orchestrator/state'
import { t } from '../../../src/renderer/src/strings/t'
import { notice, orchestrators, root, withWorkHarness, work, restart } from './work-harness'

withWorkHarness()

it('keeps the Auto notice across a restart without a conversation, then says it once', async () => {
  await orchestrators.flush()
  const old = newOrchestrator('p', [])
  delete old.tasksAtOnceMigrated
  old.settings.tasksAtOnce = 3
  await writeFile(join(root, 'orchestrators', 'p.json'), JSON.stringify(old))
  await restart()
  expect(orchestrators.get('p').tasksAtOnceMigrated).toBe('pending')
  await orchestrators.flush()
  await restart()
  await work.reconcile('p')
  expect(notice).not.toHaveBeenCalled()
  const { sessionId } = await work.openSession('p')
  expect(notice).toHaveBeenCalledWith(sessionId, t('orchestrator.line.tasksAtOnceAuto'))
  expect(orchestrators.get('p').tasksAtOnceMigrated).toBe('done')
  await orchestrators.flush()
  await restart()
  await work.openSession('p')
  expect(
    notice.mock.calls.filter(([, line]) => line === t('orchestrator.line.tasksAtOnceAuto'))
  ).toHaveLength(1)
})

it('announces a pending migration in an existing conversation once after reopening', async () => {
  const { sessionId } = await work.openSession('p')
  await orchestrators.flush()
  const old = orchestrators.get('p')
  delete old.tasksAtOnceMigrated
  old.settings.tasksAtOnce = 3
  await writeFile(join(root, 'orchestrators', 'p.json'), JSON.stringify(old))
  await restart()
  await work.reconcile('p')
  await work.reconcile('p')
  expect(
    notice.mock.calls.filter(([, line]) => line === t('orchestrator.line.tasksAtOnceAuto'))
  ).toEqual([[sessionId, t('orchestrator.line.tasksAtOnceAuto')]])
})
