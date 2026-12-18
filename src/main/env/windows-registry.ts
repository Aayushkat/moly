import { win32 } from 'node:path'
import { messageOf } from '../../shared/errors'
import { runFile } from '../process/spawn'
import { parseRegQuery, type RegistryValues } from './windows-path'

/** Runs reg.exe; resolves with stdout, rejects on a non-zero exit or a timeout. */
export type RunReg = (args: string[]) => Promise<string>

const MACHINE_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'
const USER_KEY = 'HKCU\\Environment'
const REG_TIMEOUT_MS = 5000
const REG_MAX_OUTPUT = 1024 * 1024

/** The machine and user environment keys, each null when it could not be read. */
export async function readRegistryEnvironment(
  run: RunReg
): Promise<{ machine: RegistryValues | null; user: RegistryValues | null }> {
  const [machine, user] = await Promise.all([readKey(run, MACHINE_KEY), readKey(run, USER_KEY)])
  return { machine, user }
}

// The log names the key and reg.exe's error, never its output: values can hold secrets.
async function readKey(run: RunReg, key: string): Promise<RegistryValues | null> {
  let output: string
  try {
    output = await run(['query', key])
  } catch (error) {
    console.warn(`Reading the registry key ${key} failed; its Path is skipped: ${messageOf(error)}`)
    return null
  }
  const values = parseRegQuery(output)
  if (values === null)
    console.warn(`The registry key ${key} was not in reg.exe's output; its Path is skipped`)
  return values
}

/** reg.exe by absolute path, never looked up on PATH. */
export const runReg: RunReg = async (args) => {
  const systemRoot = process.env['SYSTEMROOT']
  if (!systemRoot) throw new Error('SYSTEMROOT is not set')
  const reg = win32.join(systemRoot, 'System32', 'reg.exe')
  const { stdout } = await runFile(reg, args, {
    timeout: REG_TIMEOUT_MS,
    maxBuffer: REG_MAX_OUTPUT
  })
  return stdout
}
