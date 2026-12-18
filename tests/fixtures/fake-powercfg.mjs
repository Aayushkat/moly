// Windows' powercfg as far as the lid action goes, for e2e: `<state.json> <powercfg arguments>`. The state
// file holds the schemes and which one is active; a fresh one starts on Balanced with the lid set to Sleep.
// The output is powercfg's English text, which Moly reads only for its GUIDs and 0x numbers.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const BALANCED = '381b4222-f694-41f0-9685-ff5bb260df2e'
const SLEEP = 1

const [stateFile, command, scheme, , , value] = process.argv.slice(2)
const state = existsSync(stateFile)
  ? JSON.parse(readFileSync(stateFile, 'utf8'))
  : { active: BALANCED, schemes: { [BALANCED]: { ac: SLEEP, dc: SLEEP } } }

function values() {
  const found = state.schemes[scheme]
  if (!found) {
    process.stderr.write(`The power scheme ${scheme} does not exist.\n`)
    process.exit(1)
  }
  return found
}

function save() {
  mkdirSync(dirname(stateFile), { recursive: true })
  writeFileSync(stateFile, JSON.stringify(state))
}

const hex = (index) => `0x${index.toString(16).padStart(8, '0')}`

switch (command) {
  case '/getactivescheme':
    process.stdout.write(`Power Scheme GUID: ${state.active}  (Balanced)\r\n`)
    break
  case '/list':
    for (const guid of Object.keys(state.schemes))
      process.stdout.write(`Power Scheme GUID: ${guid}  (Plan)\r\n`)
    break
  case '/q': {
    const current = values()
    process.stdout.write(
      [
        `Power Scheme GUID: ${scheme}  (Balanced)`,
        '  Subgroup GUID: 4f971e89-eebd-4455-a8de-9e59040e7347  (Power buttons and lid)',
        '    Power Setting GUID: 5ca83367-6e45-459f-a27b-476b1d01c936  (Lid close action)',
        '      Possible Setting Index: 000',
        '      Possible Setting Index: 001',
        `    Current AC Power Setting Index: ${hex(current.ac)}`,
        `    Current DC Power Setting Index: ${hex(current.dc)}`,
        ''
      ].join('\r\n')
    )
    break
  }
  case '/setacvalueindex':
  case '/setdcvalueindex':
    values()[command === '/setacvalueindex' ? 'ac' : 'dc'] = Number(value)
    save()
    break
  case '/setactive':
    values()
    state.active = scheme
    save()
    break
  default:
    process.stderr.write(`Unexpected powercfg ${process.argv.slice(3).join(' ')}\n`)
    process.exit(1)
}
