import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createTccRefusalReader, type AccessRefusal } from '../../src/main/folder-access/tcc-log'
import { folderOf } from '../../src/shared/folder-access'

const MOLY = 'dev.molylab.app'

// Recorded without sudo on macOS 26 with `log stream`/`log show --style ndjson` and the predicate
// subsystem == "com.apple.TCC" AND eventMessage BEGINSWITH AUTHREQ_CTX/AUTHREQ_ATTRIBUTION/AUTHREQ_RESULT;
// each entry is cut down to eventMessage, the one field the reader uses.
const recorded = readFileSync('tests/fixtures/tcc-log/refusals.ndjson', 'utf8').split('\n')

function refusalsIn(lines: readonly string[], bundleId = MOLY): AccessRefusal[] {
  const read = createTccRefusalReader(bundleId)
  return lines.flatMap((line) => read(line) ?? [])
}

function requestLines(msgId: string): string[] {
  return recorded.filter((line) => line.includes(`msgID=${msgId},`))
}

describe('createTccRefusalReader', () => {
  it('reads the folder and Full Disk Access refusals charged to Moly, and which process asked', () => {
    expect(refusalsIn(recorded)).toEqual([
      {
        service: 'SystemPolicyDesktopFolder',
        accessingPid: 22015,
        accessingPath: '/Library/Developer/CommandLineTools/usr/bin/stapler',
        loggedAt: null
      },
      {
        service: 'SystemPolicyAllFiles',
        accessingPid: 32642,
        accessingPath: '/usr/bin/sqlite3',
        loggedAt: null
      },
      {
        service: 'SystemPolicyDocumentsFolder',
        accessingPid: 33924,
        accessingPath: '/bin/ls',
        loggedAt: null
      }
    ])
  })

  it('reads a Downloads refusal, made from the recorded Documents one: none is recorded yet', () => {
    const lines = requestLines('77517.64').map((line) =>
      line.replace(
        'kTCCServiceSystemPolicyDocumentsFolder',
        'kTCCServiceSystemPolicyDownloadsFolder'
      )
    )
    expect(refusalsIn(lines)).toEqual([
      expect.objectContaining({ service: 'SystemPolicyDownloadsFolder' })
    ])
  })

  it('times a refusal by the log entry', () => {
    const lines = requestLines('77517.64').map((line) =>
      line.replace('{', '{"timestamp": "2026-12-10 12:02:21.790524+0400", ')
    )
    expect(refusalsIn(lines)).toEqual([
      expect.objectContaining({ loggedAt: Date.parse('2026-12-10T08:02:21.790Z') })
    ])
  })

  it('names the folder each service guards', () => {
    expect(folderOf('SystemPolicyDownloadsFolder')).toBe('Downloads')
    expect(folderOf('SystemPolicyAllFiles')).toBeNull()
  })

  it('charges a refusal to the responsible app, not the process that touched the folder', () => {
    expect(refusalsIn(recorded, 'com.apple.ls')).toEqual([])
  })

  it('ignores preflight denials, unwatched services and granted access', () => {
    const ignored = ['77517.63', '77517.70', '72460.136'].flatMap(requestLines)
    expect(ignored).toHaveLength(9)
    expect(refusalsIn(ignored)).toEqual([])
    expect(refusalsIn(ignored, 'com.apple.Terminal')).toEqual([])
  })

  it('returns nothing for lines it does not know instead of throwing', () => {
    const unknown = [
      '',
      'Filtering the log data using "subsystem == "com.apple.TCC""',
      '{"eventMessage":',
      'null',
      '{"eventMessage":42}',
      '{"eventMessage":"AUTHREQ_CTX: msgID=1.1, service=kTCCServiceSystemPolicyDesktopFolder"}',
      '{"eventMessage":"AUTHREQ_ATTRIBUTION: msgID=1.1, attribution={},"}',
      '{"eventMessage":"AUTHREQ_RESULT: msgID=1.1, authValue=none"}'
    ]
    expect(refusalsIn(unknown)).toEqual([])
  })

  it('needs the request context first', () => {
    const [context, attribution, result] = requestLines('77517.64')
    expect(refusalsIn([attribution, result, context])).toEqual([])
  })

  it('forgets the oldest unanswered requests once too many are open', () => {
    const [context, attribution, result] = requestLines('77517.64')
    const unanswered = Array.from({ length: 64 }, (_, n) =>
      context.replace('msgID=77517.64,', `msgID=9.${n},`)
    )
    expect(refusalsIn([context, ...unanswered.slice(0, 63), attribution, result])).toHaveLength(1)
    expect(refusalsIn([context, ...unanswered, attribution, result])).toEqual([])
  })
})
