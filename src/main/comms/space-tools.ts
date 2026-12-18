import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/t'
import type { SessionManager } from '../agents/session-manager'
import type { StateStore } from '../store'
import type { CommandRegistry } from './command-registry'
import type { PullsSnapshot } from '../../shared/pull-requests'
import { OVERVIEW_PAGE, spaceOverview } from './overview'
import { findByRef } from './find-by-ref'

export function registerSpaceTools(
  mcp: { commands: Pick<CommandRegistry, 'add'> },
  deps: {
    store: Pick<StateStore, 'get'>
    attention: Pick<SessionManager, 'getPendingAttention'>
    pulls: () => PullsSnapshot
  }
): void {
  mcp.commands.add({
    name: 'find_by_ref',
    shape: { ref: z.string().trim().min(1).max(2000) },
    run: async (ctx, { ref }) =>
      findByRef(deps.store.get(), deps.attention.getPendingAttention(), deps.pulls(), ctx, ref),
    description: tEnglish('comms.findByRef.description'),
    access: 'read',
    area: 'sessions',
    forApps: true
  })
  mcp.commands.add({
    name: 'overview',
    shape: {
      cursor: z.string().max(200).optional(),
      limit: z.number().int().min(1).max(OVERVIEW_PAGE.max).default(OVERVIEW_PAGE.default)
    },
    run: async (ctx, page) =>
      spaceOverview(
        deps.store.get(),
        deps.attention.getPendingAttention(),
        deps.pulls(),
        ctx,
        page
      ),
    description: tEnglish('comms.overview.description'),
    access: 'read',
    area: 'sessions',
    forApps: true
  })
}
