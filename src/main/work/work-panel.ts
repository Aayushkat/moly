import type { PresetResult, Session, WorkChecks, WorkItem } from '../../shared/types'
import { t, tEnglish } from '../../renderer/src/strings/t'
import { namedFiles } from '../../shared/named-files'
import type { SessionManager } from '../agents/session-manager'
import { validateSkillName } from '../skills/placement'
import type { StateStore } from '../store'
import { chainOf } from './chain'
import type { ChecksFiles } from './checks-files'
import { editFlow } from './flow-edit'
import { logTotalsFailure, type SkillStats } from './skill-stats'
import { moveToFixed } from './stats'
import { flowSession } from './flow-session'
import { changeItem } from './save-item'
import {
  dismissLook,
  emptyChecks,
  findItem,
  fixRemarkAnyway,
  remarksOf,
  type ItemChecks
} from './work-items'

const NAMED_FILES = 20

// What the user does from the Skill flow panel: reading the remarks, dismissing, and sending work back.
export class WorkPanel {
  constructor(
    private readonly d: {
      store: Pick<StateStore, 'read' | 'update'>
      checks: Pick<ChecksFiles, 'read' | 'update'>
      stats: Pick<SkillStats, 'update' | 'today'>
      sessions: Pick<SessionManager, 'enqueue'>
      placeInSpace: (spaceId: string, names: string[]) => Promise<PresetResult>
    }
  ) {}

  async read(sessionId: string): Promise<WorkChecks> {
    const session = this.d.store.read((state) => state.sessions.find(({ id }) => id === sessionId))
    if (!session?.work) return {}
    const file = await this.d.checks.read(chainOf(session))
    return Object.fromEntries(
      session.work.items.map((item) => [
        item.id,
        remarksOf(file.items[item.id] ?? emptyChecks(), item)
      ])
    )
  }

  async fixAnyway(sessionId: string, itemId: string, finding: string): Promise<void> {
    const session = this.live(sessionId)
    const item = findItem(session.work, itemId)
    const file = await this.d.checks.read(chainOf(session))
    const remark = remarksOf(file.items[itemId] ?? emptyChecks(), item)
      .flatMap((step) => step.remarks)
      .find(({ id }) => id === finding)
    if (remark?.outcome !== 'declined') throw new Error(t('work.notDeclined', { finding }))
    const { move } = await this.change(sessionId, itemId, (current, checks) =>
      fixRemarkAnyway(current, checks, finding)
    )
    if (move)
      await this.d.stats
        .update((stats) => moveToFixed(stats, move.day, move.skill))
        .catch(logTotalsFailure)
    await this.d.sessions.enqueue(sessionId, {
      origin: 'message',
      text: tEnglish('work.fixAnyway', {
        finding,
        item: item.id,
        title: item.title,
        remark: remark.text
      }),
      startsTurn: true
    })
  }

  async dismiss(sessionId: string, itemId: string): Promise<void> {
    await this.change(sessionId, itemId, dismissLook)
  }

  // The list clears when the agent starts a work item for these files.
  async checkUnchecked(sessionId: string): Promise<void> {
    const files = this.live(sessionId).work?.unchecked ?? []
    if (files.length === 0) throw new Error(t('work.noUnchecked'))
    await this.d.sessions.enqueue(sessionId, {
      origin: 'message',
      text: tEnglish('work.checkChanges', { files: namedFiles(files, NAMED_FILES, tEnglish) }),
      startsTurn: true
    })
  }

  // Skills the edit adds are placed in the session's space first, so no step names a skill the agent lacks.
  async editFlow(sessionId: string, skills: string[]): Promise<PresetResult | null> {
    const before = this.d.store.read((state) => {
      const live = flowSession(state, sessionId)
      const space = state.projects.find(({ id }) => id === live?.task.projectId)?.spaceId
      return live && { ...live.session, spaceId: space }
    })
    const flow = before?.skillFlow
    if (!flow) throw new Error(t('work.notActive'))
    skills.forEach(validateSkillName)
    // Refuses an invalid flow before anything is placed; the edit itself is made after placement.
    editFlow(flow, before.work, skills)
    const added = skills.filter((name) => !flow.skills.includes(name))
    const placed = added.length ? await this.place(before.spaceId, added) : null
    // Placement waits on the skills queue; the edit applies to the session as it is now.
    const session = this.live(sessionId)
    if (!session.skillFlow) throw new Error(t('work.notActive'))
    const edit = editFlow(session.skillFlow, session.work, skills)
    this.d.store.update((draft) => {
      const target = draft.sessions.find(({ id }) => id === sessionId)
      if (!target) return
      target.skillFlow = edit.flow
      if (edit.work) target.work = edit.work
    })
    if (edit.line)
      await this.d.sessions.enqueue(sessionId, {
        origin: 'message',
        text: edit.line,
        startsTurn: false
      })
    return placed
  }

  private async place(spaceId: string | undefined, names: string[]): Promise<PresetResult> {
    if (!spaceId) throw new Error(t('work.flow.noSpace'))
    const result = await this.d.placeInSpace(spaceId, names)
    if (result.failed.length)
      throw new Error(
        t('work.flow.placeFailed', {
          reasons: result.failed.map(({ path, message }) => `${path}: ${message}`).join('\n')
        })
      )
    return result
  }

  // The work items stay; without a flow the tools, nudges and preamble rules are gone for later turns.
  async turnOff(sessionId: string): Promise<void> {
    this.live(sessionId)
    this.d.store.update((draft) => {
      const target = draft.sessions.find(({ id }) => id === sessionId)
      if (target) delete target.skillFlow
    })
  }

  private live(sessionId: string): Session {
    const live = this.d.store.read((state) => flowSession(state, sessionId))
    if (!live) throw new Error(t('work.notActive'))
    return live.session
  }

  private async change<T extends { item: WorkItem; checks: ItemChecks }>(
    sessionId: string,
    itemId: string,
    apply: (item: WorkItem, checks: ItemChecks) => T
  ): Promise<T> {
    const session = this.live(sessionId)
    return changeItem(
      this.d,
      sessionId,
      chainOf(session),
      () => this.live(sessionId).work,
      itemId,
      apply
    )
  }
}
