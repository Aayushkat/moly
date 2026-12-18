import { lexicalPath, parseCommandLine } from './command-risk'
import { commandOf, pathsOf, type AskedCall } from './permissions'
import { escapeRegExp } from './reg-exp'

export type IsolationTarget =
  | { kind: 'folder'; path: string }
  | { kind: 'file'; path: string }
  | { kind: 'command'; pattern: string }

// Built from the targets Claude's deny rules are rendered from, but matched more widely, since for
// an agent without deny rules of its own this is the only check before a command runs. A command is
// refused when a pattern, or a folder's or file's path anywhere, matches a simple command read from
// its program on: the first word past assignments and lead-ins such as `env`, `sudo`, `then` or `{`
// with their options and option values, a subshell's `(`, a function's definition, or the word
// after `-exec`. The program is also tried by its file name, and when it holds a parameter (`$s`)
// as each program its literal text could complete (`${s}urity`), and as each program a pattern
// names: every one when the line sets that parameter, else those it names. A line the parser
// cannot read, or one that hands a script to a shell or another interpreter, is matched as text
// from any position, its parameters completed the same way and its quotes, substitutions and
// braces turned to spaces. A request's files are refused inside a folder or as the file, and when a
// path is not absolute: ACP sends absolute paths, so any other cannot be checked.
export function isolationRefuses(request: AskedCall, targets: IsolationTarget[]): boolean {
  const patterns = targets.map((target) =>
    target.kind === 'command' ? target.pattern : `*${target.path}*`
  )
  const asked = commandOf(request)
  if (asked !== null) {
    const command = withAnsiCDecoded(asked)
    const programs = [
      ...new Set(
        targets.flatMap((target) =>
          target.kind === 'command' && !target.pattern.startsWith('*')
            ? [target.pattern.split(' ')[0]]
            : []
        )
      )
    ]
    const runs = commandRuns(command, programs)
    const tried =
      runs ??
      [command, command.replace(QUOTING, ''), ...completions(command, programs)].map((text) =>
        text.replace(/[`'"$(){}]/g, ' ')
      )
    return patterns.some((pattern) =>
      tried.some((run) => globMatch(runs ? pattern : `*${pattern}`, run))
    )
  }
  return pathsOf(request).some((path) => {
    const resolved = path.startsWith('/') ? lexicalPath(path, '/') : null
    return resolved === null || targets.some((target) => holds(target, resolved))
  })
}

function holds(target: IsolationTarget, path: string): boolean {
  switch (target.kind) {
    case 'file':
      return path === target.path
    case 'folder':
      return path === target.path || path.startsWith(`${target.path}/`)
    case 'command':
      return false
  }
}

const listed = (...lists: string[]): string[] => lists.flatMap((list) => list.split(' '))
const LEAD_INS = new Set(
  listed(
    'env nohup xargs time exec command builtin nice ionice timeout gtimeout caffeinate unbuffer',
    'sudo doas arch stdbuf script watch then else do if while until function ! {'
  )
)
const SCRIPT_RUNNERS = new Set(
  listed(
    'sh bash zsh dash ksh fish eval source . osascript',
    'awk gawk nawk mawk python python3 perl ruby node'
  )
)
const EXEC_FLAGS = new Set(['-exec', '-execdir', '-ok', '-okdir'])
const NAME = /^[A-Za-z_]\w*$/
// A parameter's name: a variable, a positional parameter or a special one.
const PARAMETER_NAME = '(?:[A-Za-z_]\\w*|[0-9@*#?$!-])'
const PARAMETER_START = new RegExp(`^\\$${PARAMETER_NAME}`)
// Set by whoever starts a function or script, so always counted as set.
const POSITIONAL = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '@', '*']

// `$'…'` written out as the text it stands for, so an escape cannot spell a program.
function withAnsiCDecoded(line: string): string {
  return line.replace(/\$'((?:[^'\\]|\\.)*)'/g, (_, body: string) =>
    body.replace(
      /\\(x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|[0-7]{1,3}|.)/g,
      (_escape, code: string) =>
        /^[xuU]./.test(code)
          ? String.fromCodePoint(Math.min(parseInt(code.slice(1), 16), 0x10ffff))
          : /^[0-7]/.test(code)
            ? String.fromCharCode(parseInt(code, 8))
            : code
    )
  )
}

// The word with each `${s:-word}` or `${s:=word}` written as its word, as when `s` is unset.
function withDefaults(word: string): string {
  const inner = new RegExp(`\\$\\{${PARAMETER_NAME}:?[-=]([^{}]*)\\}`, 'g')
  let current = word
  for (
    let next = current.replace(inner, '$1');
    next !== current;
    next = current.replace(inner, '$1')
  )
    current = next
  return current
}
// The literal text around and between a word's parameters: `$s`, and `${…}` up to its matching
// brace, so an operator's word may hold parameters of its own (`${s:-se${t}c}`).
function literalsOf(word: string): string[] {
  const literals = ['']
  let at = 0
  while (at < word.length) {
    const name = PARAMETER_START.exec(word.slice(at))?.[0]
    if (name) {
      literals.push('')
      at += name.length
    } else if (word.startsWith('${', at)) {
      let depth = 0
      at++
      do {
        if (word[at] === '{') depth++
        else if (word[at] === '}') depth--
        at++
      } while (depth > 0 && at < word.length)
      literals.push('')
    } else {
      literals[literals.length - 1] += word[at]
      at++
    }
  }
  return literals
}

const QUOTING = /['"\\]/g
const SETS_A_NAME = new RegExp(
  `(?:^|[\\s;&|(])(?:${[
    '[A-Za-z_]\\w*\\+?=',
    '(?:read|for|select|mapfile|readarray)(?:\\s+-\\S+)*\\s+[A-Za-z_]',
    'printf\\s.*-v\\s'
  ].join('|')})`
)

// The line with each span that could spell a refused program written as that program. Quoting is
// not read: every `$` is tried with every `}` after it (or its name's end), together with the
// literal text and quotes right around them, so no quote the shell reads differently can hide a
// parameter. A span of parameters alone stands for the programs the line names, or for every one
// when the line sets a name.
function completions(line: string, programs: string[]): string[] {
  const standIns =
    SETS_A_NAME.test(line) || new RegExp(`\\$\\{?[${POSITIONAL.join('')}]`).test(line)
      ? programs
      : programs.filter((program) => line.includes(program.split('/').pop() ?? program))
  const texts: string[] = []
  for (let start = line.indexOf('$'); start >= 0; start = line.indexOf('$', start + 1)) {
    const name = PARAMETER_START.exec(line.slice(start))?.[0]
    const ends = name
      ? [start + name.length]
      : [...line.slice(start).matchAll(/\}/g)].map(({ index }) => start + index + 1)
    const from = start - (/[\w./'"\\-]*$/.exec(line.slice(0, start))?.[0].length ?? 0)
    for (const end of ends) {
      const to = end + (/^[\w./'"\\-]*/.exec(line.slice(end))?.[0].length ?? 0)
      const word = line.slice(from, to).replace(QUOTING, '')
      const alone = literalsOf(word).join('') === ''
      for (const program of alone ? standIns : fittingPrograms(word, programs)) {
        texts.push(`${line.slice(0, from)}${program}${line.slice(to)}`)
      }
    }
  }
  return texts
}

// The programs a word could spell once its parameters expand, each standing for any text, judged
// by the literal text around and between them.
function fittingPrograms(word: string, programs: string[]): string[] {
  const readings = [...new Set([word, withDefaults(word)])].flatMap((reading) => {
    const literals = literalsOf(reading)
    return literals.join('') === ''
      ? []
      : [new RegExp(`^${literals.map(escapeRegExp).join('.*')}$`, 's')]
  })
  return programs.filter((program) => readings.some((spelled) => spelled.test(program)))
}

// Whether the word at this position is a name a builtin sets: `for s`, `select s`, `read s`,
// `mapfile s`, `printf -v s`.
function setsName(words: string[], at: number): boolean {
  const before = words[at - 1]
  const after = (setter: string): boolean => words.slice(0, at).includes(setter)
  return (
    NAME.test(words[at]) &&
    (before === 'for' ||
      before === 'select' ||
      (before === '-v' && after('printf')) ||
      ['read', 'mapfile', 'readarray'].some(after))
  )
}

// Null when the line cannot be read, or runs a script whose commands this line does not show.
function commandRuns(line: string, programs: string[]): string[] | null {
  const commands = parseCommandLine(line)
  if (commands === null) return null
  const assigned = new Set([
    ...POSITIONAL,
    ...commands.flatMap(({ words }) =>
      words.flatMap((word, at) => {
        const assignment = /^([A-Za-z_]\w*)\+?=/.exec(word)?.[1]
        if (assignment) return [assignment]
        return setsName(words, at) ? [word] : []
      })
    )
  ])
  const named = programs.filter((program) => line.includes(program.split('/').pop() ?? program))
  const runs: string[] = []
  for (const { words } of commands) {
    let scanning = true
    let led = false
    for (const [at, word] of words.entries()) {
      const before = words[at - 1] ?? ''
      if (!scanning && !EXEC_FLAGS.has(before)) continue
      const bare = word.replace(/^\(+/, '')
      const name = bare.split('/').pop() ?? bare
      if (SCRIPT_RUNNERS.has(name)) return null
      const rest = words.slice(at + 1)
      const parameters = [...bare.matchAll(new RegExp(`\\$\\{?(${PARAMETER_NAME})`, 'g'))].map(
        ([, parameter]) => parameter
      )
      const guesses = parameters.some((parameter) => assigned.has(parameter)) ? programs : named
      const fits = fittingPrograms(bare, programs)
      for (const program of [bare, name, ...fits, ...(parameters.length > 0 ? guesses : [])]) {
        runs.push([program, ...rest].join(' '))
      }
      const leadIn =
        LEAD_INS.has(name) ||
        bare === '' ||
        bare === ')' ||
        /\(\)\{?$/.test(bare) ||
        before === 'function' ||
        words[at + 1] === '()'
      const option = /^(-|\d+$)/.test(bare) || before.startsWith('-')
      scanning = leadIn || /^[A-Za-z_]\w*\+?=/.test(bare) || (led && option)
      led ||= leadIn
    }
  }
  return runs
}

function globMatch(pattern: string, text: string): boolean {
  return new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.*')}$`, 's').test(text)
}
