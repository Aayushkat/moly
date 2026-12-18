import type { CliCommand } from '../agents/cli-command'
import { shellQuote } from '../shell-quote'
import type { GuardName, Insert } from './decide'
import type { RefusalCode } from './guard-env'

/** What the policy tells a launcher: refuse with a code, or run a program with added arguments. */
export type Plan =
  { verdict: 'refuse'; code: RefusalCode } | ({ verdict: 'run'; path: string } & Insert)

/**
 * The run plan for `real` and the decision's added arguments; null when the program's own leading
 * arguments (an npm launcher's script) would have to precede a kept first argument.
 */
export function runPlan(real: CliCommand, insert: Insert): Plan | null {
  if (real.args.length > 0 && insert.at === 1) return null
  return { verdict: 'run', path: real.command, at: insert.at, args: [...real.args, ...insert.args] }
}

const REFUSE = 'moly-refuse'
const RUN = 'moly-run'

/**
 * The policy's stdout for a launcher: one value per line, the added arguments last first so the
 * launcher can push each in front of "$@". Null when a value cannot travel as one line.
 */
export function planText(plan: Plan): string | null {
  if (plan.verdict === 'refuse') return `${REFUSE} ${plan.code}\n`
  const values = [plan.path, ...plan.args]
  if (values.some((value) => value === '' || /[\r\n]/.test(value))) return null
  return [RUN, plan.path, String(plan.at), ...plan.args.toReversed()]
    .map((line) => `${line}\n`)
    .join('')
}

/**
 * A POSIX sh launcher that asks the policy and then execs the real program with the caller's own
 * "$@", stdin and signals. It uses shell builtins only, so a hostile PATH cannot swap a helper,
 * and no here-document, which bash 3.2 writes to a temp file a sandbox may forbid.
 * Anything but a well-formed plan refuses with 126.
 * ELECTRON_RUN_AS_NODE needs the executable's RunAsNode fuse on: scripts/windows-bundle.mjs and the
 * packaged e2e check it.
 * NODE_OPTIONS is unset for the policy, not emptied: a Developer ID signed Electron started by
 * another program strips it and logs an error to the caller's stderr when it is set at all.
 */
export function shLauncher(o: {
  runner: string
  policy: string
  name: GuardName
  ownDir: string
  drop: readonly string[]
  unavailable: string
}): string {
  return `#!/bin/sh
set -u
moly_plan=$(unset NODE_OPTIONS; ELECTRON_RUN_AS_NODE=1 ${shellQuote(o.runner)} ${shellQuote(o.policy)} plan ${shellQuote(o.name)} ${shellQuote(o.ownDir)} "$@" </dev/null) || moly_plan=
moly_nl='
'
moly_rest=$moly_plan$moly_nl
moly_line=\${moly_rest%%"$moly_nl"*}; moly_rest=\${moly_rest#*"$moly_nl"}
moly_real=
case $moly_line in
  '${REFUSE} 1') exit 1 ;;
  '${REFUSE} 127') exit 127 ;;
  ${RUN})
    moly_program=\${moly_rest%%"$moly_nl"*}; moly_rest=\${moly_rest#*"$moly_nl"}
    moly_at=\${moly_rest%%"$moly_nl"*}; moly_rest=\${moly_rest#*"$moly_nl"}
    case $moly_at in
      0) moly_real=$moly_program ;;
      1) if [ $# -gt 0 ]; then moly_first=$1; shift; moly_real=$moly_program; fi ;;
    esac
    if [ -n "$moly_real" ]; then
      while [ -n "$moly_rest" ]; do
        moly_line=\${moly_rest%%"$moly_nl"*}; moly_rest=\${moly_rest#*"$moly_nl"}
        set -- "$moly_line" "$@"
      done
      if [ "$moly_at" = 1 ]; then set -- "$moly_first" "$@"; fi
    fi
    ;;
esac
if [ -z "$moly_real" ]; then
  printf '%s\\n' ${shellQuote(o.unavailable)} >&2
  exit 126
fi
unset ${o.drop.join(' ')}
exec "$moly_real" "$@"
`
}
