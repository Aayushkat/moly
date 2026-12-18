import { defaultLoginVendorOf } from '../../../shared/types'
import { needsAccountSignIn } from '../account-health'
import { accountLoginBusy, openSettings, startAccountLogin, useMoly } from '../store'
import { t } from '../strings/t'

// Shown only while the account still needs signing in, so an old notice offers nothing stale.
// The sign-in runs in Settings › Accounts, which shows its progress and takes a pasted code. The
// default login has no sign-in in Moly; its row there says how to sign it in.
export function SignInAgain({ accountId }: { accountId: string }): React.JSX.Element | null {
  const defaultVendor = defaultLoginVendorOf(accountId)
  const vendor = useMoly(
    (store) => defaultVendor ?? store.state?.aiAccounts.find(({ id }) => id === accountId)?.vendor
  )
  const needed = useMoly((store) => needsAccountSignIn(store.accountHealth[accountId]))
  const busy = useMoly((store) => accountLoginBusy(store.accountLogin))
  if (vendor === undefined || !needed) return null
  return (
    <button
      type="button"
      className="link"
      disabled={busy && defaultVendor === undefined}
      onClick={() => {
        openSettings('accounts', null, null, { accountId })
        if (defaultVendor === undefined) startAccountLogin(vendor, { accountId })
      }}
    >
      {t('accounts.signInAgain')}
    </button>
  )
}
