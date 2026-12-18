import { spaceLinearAccount } from '../../shared/linear'
import type { LinearSetup } from '../../shared/types'
import { plural, t } from '../../renderer/src/strings/t'
import { byId } from '../../shared/by-id'
import { readSecret } from '../secrets/owned'
import type { StateStore } from '../store'
import { LinearKeyRejected } from './api'
import { readLinearCredential } from './credentials'
import { LINEAR_LISTED, listLinearTickets } from '../tickets/linear'

export interface LinearSetupDeps {
  store: StateStore
  readSecret?: typeof readSecret
  listLinearTickets?: typeof listLinearTickets
}

export async function linearSetup(d: LinearSetupDeps, spaceId: string): Promise<LinearSetup> {
  const state = d.store.get()
  byId(state.spaces, spaceId, 'space')
  const account = spaceLinearAccount(state, spaceId)
  const result: LinearSetup = {
    account: account?.label ?? null,
    key: { status: 'pending', message: t('linear.key.none') },
    tickets: { status: 'pending', message: t('linear.source.waiting'), count: null },
    ready: false
  }
  if (!account) return result
  try {
    const key = await readLinearCredential(account.secretRef, d.readSecret)
    if (!key) {
      result.key = {
        status: 'pending',
        message: t('linear.key.missing', { server: account.label })
      }
      return result
    }
    const count = (await (d.listLinearTickets ?? listLinearTickets)(key)).length
    const message =
      count === 0
        ? t('linear.source.countNone')
        : count === LINEAR_LISTED
          ? t('linear.source.countMax')
          : plural('linear.source.count', count)
    result.key = { status: 'passed', message: t('linear.key.accepted', { server: account.label }) }
    result.tickets = { status: 'passed', count, message }
    result.ready = true
  } catch (error) {
    if (error instanceof LinearKeyRejected) {
      result.key = { status: 'failed', message: t('tickets.rejected', { server: account.label }) }
    } else {
      result.key = { status: 'pending', message: t('linear.key.stored', { server: account.label }) }
      result.tickets = { status: 'failed', count: null, message: t('tickets.linearFailed') }
    }
  }
  return result
}
