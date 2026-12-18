import { expect, it } from 'vitest'
import {
  callsInLine,
  sessionFolder,
  summarizeUsage,
  type SessionRuns,
  type SkillRun,
  type SkillCall
} from '../../src/main/skills/usage-count'

const NOW = new Date(2026, 10, 15, 18)
const at = (daysAgo: number, hour = 12): string =>
  new Date(2026, 10, 15 - daysAgo, hour).toISOString()

function assistantLine(content: unknown[], extra: object = {}): string {
  return JSON.stringify({
    type: 'assistant',
    cwd: '/work/app/sub',
    timestamp: at(0),
    message: { role: 'assistant', content },
    ...extra
  })
}

const session = (project?: string, parentRuns?: SkillRun[]): SessionRuns => ({
  project,
  runs: [],
  ...(parentRuns ? { parentRuns } : {})
})
const NONE: ReadonlySet<string> = new Set()
const INSTALLED: ReadonlySet<string> = new Set(['review', 'tdd'])

const skillUse = (id: string, skill: string): object => ({
  type: 'tool_use',
  id,
  name: 'Skill',
  input: { skill, args: 'PRIVATE-SKILL-ARGS' }
})

it('reads a Skill call with the plugin prefix as its pack and the session folder as its project', () => {
  const line = assistantLine([
    { type: 'text', text: 'PRIVATE-MESSAGE-TEXT' },
    skillUse('toolu_1', 'helpers:status-report'),
    skillUse('toolu_2', 'tdd')
  ])
  expect(callsInLine(line, session('/work/app'), NONE)).toEqual([
    { id: 'toolu_1', name: 'status-report', pack: 'helpers', at: at(0), project: '/work/app' },
    { id: 'toolu_2', name: 'tdd', at: at(0), project: '/work/app' }
  ])
})

it('ignores lines that are not Skill calls by the assistant', () => {
  const call = [skillUse('toolu_1', 'tdd')]
  expect(callsInLine(assistantLine(call, { type: 'api-request-blob' }), session(), NONE)).toEqual(
    []
  )
  expect(callsInLine(assistantLine(call, { timestamp: 'later' }), session(), NONE)).toEqual([])
  expect(
    callsInLine(assistantLine([{ ...skillUse('toolu_1', 'x'), name: 'Read' }]), session(), NONE)
  ).toEqual([])
  expect(callsInLine(assistantLine([skillUse('toolu_1', 'pack:')]), session(), NONE)).toEqual([])
  expect(callsInLine('{"broken":', session(), NONE)).toEqual([])
})

it('takes the session folder from the line cwd', () => {
  expect(sessionFolder(JSON.stringify({ type: 'user', cwd: '/work/app' }))).toBe('/work/app')
  expect(sessionFolder(JSON.stringify({ type: 'summary' }))).toBeUndefined()
  expect(sessionFolder('{"cwd":')).toBeUndefined()
})

it('counts per skill, per day for the last 30 days and per project', () => {
  const call = (id: string, name: string, when: string, project = '/work/app'): SkillCall => ({
    id,
    name,
    at: when,
    project
  })
  const usage = summarizeUsage(
    [
      call('a', 'tdd', at(0, 9)),
      call('b', 'tdd', at(0, 10)),
      call('c', 'tdd', at(29)),
      call('d', 'review', at(3), '/work/site'),
      call('e', 'tdd', at(30)),
      { id: 'f', name: 'tdd', pack: 'plugin', at: at(1) }
    ],
    NOW
  )
  expect(usage.skills).toEqual([
    { name: 'tdd', calls: 3, lastCall: at(0, 10) },
    { name: 'review', calls: 1, lastCall: at(3) },
    { name: 'tdd', pack: 'plugin', calls: 1, lastCall: at(1) }
  ])
  expect(usage.days).toHaveLength(30)
  expect(usage.days[0]).toEqual({ day: '2026-10-17', calls: 1 })
  expect(usage.days[26]).toEqual({ day: '2026-11-12', calls: 1 })
  expect(usage.days[29]).toEqual({ day: '2026-11-15', calls: 2 })
  expect(usage.days.reduce((sum, { calls }) => sum + calls, 0)).toBe(5)
  expect(usage.projects).toEqual([
    { path: '/work/app', calls: 3 },
    { path: '/work/site', calls: 1 }
  ])
})

function userLine(content: unknown, extra: object = {}): string {
  return JSON.stringify({
    type: 'user',
    uuid: 'u-1',
    timestamp: at(0),
    message: { role: 'user', content },
    ...extra
  })
}

const commandText = (name: string): string =>
  `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>PRIVATE-ARGS</command-args>`

it('counts a /name command of an installed skill and drops the plugin prefix as the pack', () => {
  expect(callsInLine(userLine(commandText('tdd')), session('/work/app'), INSTALLED)).toEqual([
    { id: 'command:u-1', name: 'tdd', at: at(0), project: '/work/app' }
  ])
  const text = [{ type: 'text', text: commandText('plugin:review') }]
  expect(callsInLine(userLine(text), session(), INSTALLED)).toEqual([
    { id: 'command:u-1', name: 'review', pack: 'plugin', at: at(0) }
  ])
})

it('does not count built-in commands, plain messages or the skill text the command injects', () => {
  expect(callsInLine(userLine(commandText('clear')), session(), INSTALLED)).toEqual([])
  expect(callsInLine(userLine('hello /tdd'), session(), INSTALLED)).toEqual([])
  expect(callsInLine(userLine(commandText('tdd'), { isMeta: true }), session(), INSTALLED)).toEqual(
    []
  )
})

const read = (id: string, input: object, name = 'Read'): object => ({
  type: 'tool_use',
  id,
  name,
  input
})

it('counts a read of SKILL.md with Read or inside a Bash command as a call of the folder skill', () => {
  const line = assistantLine([
    read('r1', { file_path: '/home/me/.claude/skills/tdd/SKILL.md' }),
    read(
      'b1',
      { command: 'cat ~/.claude/skills/review/SKILL.md && head skills/review/SKILL.md' },
      'Bash'
    ),
    read('r2', { file_path: '/home/me/.claude/skills/tdd/notes.md' })
  ])
  expect(callsInLine(line, session(), INSTALLED)).toEqual([
    { id: 'r1:tdd', name: 'tdd', at: at(0) },
    { id: 'b1:review', name: 'review', at: at(0) }
  ])
})

it('does not count a read right after a call of the same skill until a new user message', () => {
  const run = session()
  const readTdd = (id: string): string =>
    assistantLine([read(id, { file_path: '/s/skills/tdd/SKILL.md' })])
  expect(callsInLine(assistantLine([skillUse('t1', 'tdd')]), run, INSTALLED)).toHaveLength(1)
  expect(callsInLine(readTdd('r1'), run, INSTALLED)).toEqual([])
  expect(callsInLine(userLine([{ type: 'tool_result', content: 'x' }]), run, INSTALLED)).toEqual([])
  expect(callsInLine(readTdd('r2'), run, INSTALLED)).toEqual([])
  callsInLine(userLine('next question'), run, INSTALLED)
  expect(callsInLine(readTdd('r3'), run, INSTALLED)).toHaveLength(1)
})

it('does not count a read right after a /name command of the same skill', () => {
  const run = session()
  expect(callsInLine(userLine(commandText('tdd')), run, INSTALLED)).toHaveLength(1)
  expect(
    callsInLine(
      assistantLine([read('r1', { file_path: '/s/skills/tdd/SKILL.md' })]),
      run,
      INSTALLED
    )
  ).toEqual([])
})

it('counts only reads of installed skills at a path boundary, never globs or variables', () => {
  const line = assistantLine([
    read(
      'b1',
      {
        command:
          'ls my-skills/tdd/SKILL.md skills/other/SKILL.md skills/*/SKILL.md skills/$s/SKILL.md skills/{a,b}/SKILL.md'
      },
      'Bash'
    ),
    read('r1', { file_path: '/h/.claude/skills/tdd/SKILL.md' })
  ])
  expect(callsInLine(line, session(), INSTALLED)).toEqual([
    { id: 'r1:tdd', name: 'tdd', at: at(0) }
  ])
})

it('counts a read of a plugin skill under its plugin pack', () => {
  const path = '/h/.claude/plugins/cache/market/toolbox/5.1.0/skills/tdd/SKILL.md'
  const line = assistantLine([
    read('r1', { file_path: path }),
    read('b1', { command: `cat ${path.replace('tdd', 'review')}` }, 'Bash')
  ])
  expect(callsInLine(line, session(), INSTALLED)).toEqual([
    { id: 'r1:tdd', name: 'tdd', pack: 'toolbox', at: at(0) },
    { id: 'b1:review', name: 'review', pack: 'toolbox', at: at(0) }
  ])
})

it.each([
  'echo x > ~/.claude/skills/tdd/SKILL.md',
  "cat <<EOF >> '/h/skills/tdd/SKILL.md'",
  'sed -i s/a/b/ /h/skills/tdd/SKILL.md',
  'rm -f /h/skills/tdd/SKILL.md',
  'mv /h/skills/tdd/SKILL.md /tmp/old.md',
  'cp /tmp/new.md /h/skills/tdd/SKILL.md',
  'git add skills/tdd/SKILL.md',
  'cp -f /tmp/new.md /h/skills/tdd/SKILL.md 2>/dev/null',
  "sed -i 's/a|b/c/' /h/skills/tdd/SKILL.md",
  'echo x | tee /h/skills/tdd/SKILL.md',
  "perl -pi -e 's/a/b/' /h/skills/tdd/SKILL.md",
  'touch /h/skills/tdd/SKILL.md',
  'git checkout -- skills/tdd/SKILL.md',
  'git -C /h add skills/tdd/SKILL.md',
  'sudo rm /h/skills/tdd/SKILL.md',
  'env FOO=1 rm /h/skills/tdd/SKILL.md',
  'FOO=1 mv /h/skills/tdd/SKILL.md /tmp/old.md',
  '/bin/rm -f /h/skills/tdd/SKILL.md',
  '(rm /h/skills/tdd/SKILL.md)',
  'ls /h/skills/tdd/SKILL.md | xargs rm',
  'xargs rm /h/skills/tdd/SKILL.md',
  'git stage skills/tdd/SKILL.md',
  'echo x >| /h/skills/tdd/SKILL.md',
  'cat /tmp/a >| /h/skills/tdd/SKILL.md',
  'ln -sf /tmp/a /h/skills/tdd/SKILL.md',
  'truncate -s 0 /h/skills/tdd/SKILL.md',
  'install /tmp/a /h/skills/tdd/SKILL.md',
  'rsync /tmp/a /h/skills/tdd/SKILL.md',
  'dd if=/tmp/a of=/h/skills/tdd/SKILL.md',
  'unlink /h/skills/tdd/SKILL.md',
  'cp /h/skills/tdd/SKILL.md /tmp/copy.md',
  'echo "see skills/tdd/SKILL.md" > /tmp/notes.md',
  'grep "skills/tdd/SKILL.md" /tmp/notes.md',
  'grep "see skills/tdd/SKILL.md" /tmp/notes.md',
  "sed 's/a/b/w /h/skills/tdd/SKILL.md' /tmp/x",
  'grep -e "skills/tdd/SKILL.md" /tmp/notes.md',
  'cat /tmp/a>/h/skills/tdd/SKILL.md'
])('does not count a Bash command that is not a known reader of SKILL.md: %s', (command) => {
  expect(
    callsInLine(assistantLine([read('b1', { command }, 'Bash')]), session(), INSTALLED)
  ).toEqual([])
})

it.each([
  'head -20 /h/skills/tdd/SKILL.md',
  'sed -n 1,5p /h/skills/tdd/SKILL.md',
  'cat /h/skills/tdd/SKILL.md > /tmp/out.md',
  'grep name /h/skills/tdd/SKILL.md | less',
  'rm /tmp/x && cat /h/skills/tdd/SKILL.md',
  "echo 'a;b' && cat /h/skills/tdd/SKILL.md",
  'cat /h/skills/tdd/SKILL.md 2>&1',
  'tail -n 5 /h/skills/tdd/SKILL.md',
  'less /h/skills/tdd/SKILL.md',
  'more /h/skills/tdd/SKILL.md',
  'bat /h/skills/tdd/SKILL.md',
  'rg name /h/skills/tdd/SKILL.md',
  "awk '{print}' /h/skills/tdd/SKILL.md",
  'wc -l /h/skills/tdd/SKILL.md',
  'sudo cat /h/skills/tdd/SKILL.md',
  'env FOO=1 head /h/skills/tdd/SKILL.md',
  'FOO=1 BAR=2 grep name /h/skills/tdd/SKILL.md',
  '/bin/cat /h/skills/tdd/SKILL.md',
  'sudo env A=1 /usr/bin/cat "/h/skills/tdd/SKILL.md"',
  '(cat /h/skills/tdd/SKILL.md)',
  'sleep 1 & cat /h/skills/tdd/SKILL.md',
  ...['cat', 'head', 'tail', 'less', 'more', 'bat', 'rg name', 'wc', 'sed -n 1p', 'awk 1'].map(
    (reader) => `sudo env A=1 /usr/bin/${reader} /h/skills/tdd/SKILL.md`
  )
])('counts a Bash command that only reads SKILL.md: %s', (command) => {
  expect(
    callsInLine(assistantLine([read('b1', { command }, 'Bash')]), session(), INSTALLED)
  ).toHaveLength(1)
})

it('counts only the skill whose SKILL.md ends the path', () => {
  const command = 'cat /h/skills/a/SKILL.md/skills/tdd/SKILL.md'
  expect(
    callsInLine(assistantLine([read('b1', { command }, 'Bash')]), session(), INSTALLED).map(
      (call) => call.name
    )
  ).toEqual(['tdd'])
})

it('keeps the run when a subagent prompt arrives', () => {
  const run = session()
  callsInLine(assistantLine([skillUse('t1', 'tdd')]), run, INSTALLED)
  callsInLine(userLine('subagent prompt', { isSidechain: true }), run, INSTALLED)
  expect(run.runs).toEqual([{ name: 'tdd', from: Date.parse(at(0)) }])
})

const readTdd = (id: string, hour: number): string =>
  assistantLine([read(id, { file_path: '/s/skills/tdd/SKILL.md' })], {
    timestamp: at(0, hour),
    isSidechain: true
  })

it('does not count a subagent read during a run of its session, however late it is read', () => {
  const run = { name: 'tdd', from: Date.parse(at(0, 9)), until: Date.parse(at(0, 12)) }
  expect(callsInLine(readTdd('r1', 11), session(undefined, [run]), INSTALLED)).toEqual([])
})

it('counts a subagent read before or after the runs of its session', () => {
  const run = { name: 'tdd', from: Date.parse(at(0, 14)) }
  expect(callsInLine(readTdd('r1', 11), session(undefined, [run]), INSTALLED)).toHaveLength(1)
  const earlier = { name: 'tdd', from: Date.parse(at(0, 9)), until: Date.parse(at(0, 10)) }
  expect(callsInLine(readTdd('r2', 11), session(undefined, [earlier]), INSTALLED)).toHaveLength(1)
})

it.each([
  "cat > x <<'EOF'\ncat /h/skills/tdd/SKILL.md\nEOF",
  'cat > x <<EOF\ncat /h/skills/tdd/SKILL.md\nEOF',
  'cat > x <<"EOF"\nhead /h/skills/tdd/SKILL.md\nEOF',
  'cat > x <<-EOF\n\tcat /h/skills/tdd/SKILL.md\n\tEOF',
  'cat > x <<\\EOF\ncat /h/skills/tdd/SKILL.md\nEOF',
  'cat <<A <<B\ncat /h/skills/tdd/SKILL.md\nA\nB',
  "echo $'don\\'t'\ncat <<EOF\ncat /h/skills/tdd/SKILL.md\nEOF",
  'git commit -m "$(cat <<\'EOF\'\nSay "hi\ncat /h/skills/tdd/SKILL.md\nEOF\n)"'
])('does not count a reader line inside a heredoc body: %s', (command) => {
  expect(
    callsInLine(assistantLine([read('b1', { command }, 'Bash')]), session(), INSTALLED)
  ).toEqual([])
})

it.each([
  'echo $((1<<3))',
  'python3 -c "print(1<<2)"',
  "grep '<<EOF' notes.txt",
  'cat <<< hi',
  'cat > x <<\\EOF\nhi\nEOF'
])('counts a reader command after a line that starts no heredoc or closes one: %s', (first) => {
  const command = `${first}\ncat /h/skills/tdd/SKILL.md`
  expect(
    callsInLine(assistantLine([read('b1', { command }, 'Bash')]), session(), INSTALLED).map(
      (call) => call.name
    )
  ).toEqual(['tdd'])
})

it.each([
  'git commit -m "fix\n x << y"',
  "python3 -c '\nprint(1 << 4)'",
  "echo don't << x",
  '(( n <<= 1 ))',
  'echo $(( (a+b) << 2 ))',
  'echo hi # cat <<EOF'
])('counts a reader after a << inside quotes, arithmetic or a comment: %s', (first) => {
  const command = `${first}\ncat /h/skills/tdd/SKILL.md`
  expect(
    callsInLine(assistantLine([read('b1', { command }, 'Bash')]), session(), INSTALLED).map(
      (call) => call.name
    )
  ).toEqual(['tdd'])
})

it('counts a reader command after the heredoc closing marker', () => {
  const command = "cat > x <<'EOF'\ncat /h/skills/review/SKILL.md\nEOF\ncat /h/skills/tdd/SKILL.md"
  expect(
    callsInLine(assistantLine([read('b1', { command }, 'Bash')]), session(), INSTALLED).map(
      (call) => call.name
    )
  ).toEqual(['tdd'])
})

it('counts a reader after the heredoc closing marker that follows an ANSI-C quote with an escaped quote', () => {
  const command = "echo $'don\\'t'\ncat <<EOF\nhi\nEOF\ncat /h/skills/tdd/SKILL.md"
  expect(
    callsInLine(assistantLine([read('b1', { command }, 'Bash')]), session(), INSTALLED).map(
      (call) => call.name
    )
  ).toEqual(['tdd'])
})
