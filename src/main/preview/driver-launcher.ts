import { pathToFileURL } from 'node:url'
import { tEnglish } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import { droppedAmbientNames } from '../env-hygiene'
import { driverArgs } from './browser-mcp'

function required(name: string): string {
  const raw = process.env[name]
  const placeholder = raw?.match(/^\$\{(\w+)\}$/)
  const value = placeholder ? process.env[placeholder[1]] : raw
  if (!value) {
    process.stderr.write(`${tEnglish('preview.launcherMissing', { name })}\n`)
    process.exit(2)
  }
  return value
}

async function launch(): Promise<void> {
  const bin = required('MOLY_PREVIEW_BIN')
  const endpoint = required('MOLY_PREVIEW_WS')
  const token = required('MOLY_PREVIEW_TOKEN')
  for (const name of [...droppedAmbientNames(process.env), 'MOLY_PREVIEW_TOKEN']) {
    delete process.env[name]
  }
  // Electron-as-node makes the driver's argument parser start at argv[1].
  process.argv = [process.execPath, ...driverArgs(endpoint, token)]
  await import(/* @vite-ignore */ pathToFileURL(bin).href)
}

void launch().catch((error: unknown) => {
  process.stderr.write(`${tEnglish('preview.launcherFailed', { message: messageOf(error) })}\n`)
  process.exit(2)
})
