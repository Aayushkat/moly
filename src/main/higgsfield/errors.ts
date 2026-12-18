import { t, type StringKey } from '../../renderer/src/strings/t'
import { LocalizedError } from '../../shared/localized-error'

export class HiggsfieldError extends LocalizedError {
  constructor(key: StringKey) {
    super(key)
  }
}

export class HiggsfieldHttpError extends Error {
  constructor(readonly status: number) {
    super(t('higgsfield.unreachableError'))
  }
}
