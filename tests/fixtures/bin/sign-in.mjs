import { writeFileSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

export default function login(kind) {
  const env = process.env
  const claudePage =
    env.STUB_LOGIN_SAME_LINE === '1'
      ? ' https://claude.com/cai/oauth/authorize?state=fake\nPaste code here if prompted > \n'
      : '\nhttps://claude.ai/oauth/authorize?state=fake\nPaste code here if prompted > '
  const stream =
    kind === 'claude' || (kind === 'grok' && env.STUB_LOGIN_STREAM !== 'stderr')
      ? process.stdout
      : process.stderr
  const other = stream === process.stdout ? process.stderr : process.stdout
  const transcript = {
    gh: '\n! First copy your one-time code: ABCD-1234\nOpen this URL to continue in your web browser: https://github.com/login/device\n',
    claude: `Opening browser to sign in…\nIf the browser didn't open, visit:${claudePage}`,
    codex:
      'Starting local login server on http://localhost:1455.\nIf your browser did not open, navigate to this URL to authenticate:\n\nhttps://auth.openai.com/oauth/authorize?state=fake\n',
    grok: 'Opening browser…\nhttps://auth.x.ai/oauth2/authorize?state=fake&redirect_uri=http%3A%2F%2F127.0.0.1%3A5123%2Fcallback\n'
  }[kind]
  const output = env.STUB_LOGIN_OUTPUT ?? transcript
  setInterval(() => {}, 1000)
  process.on('SIGTERM', () => {
    if (env.STUB_LOGIN_IGNORE_TERM !== '1') process.exit(0)
  })
  const print = () => {
    const written = () => {
      if (kind === 'grok' && env.STUB_LOGIN_EXIT === undefined) {
        writeFileSync(join(env.GROK_HOME, 'auth.json'), '{"marker":"grok-secret-marker"}')
        process.stdout.write('Signed in as grok-user@example.com\n', () => process.exit(0))
      }
      if (env.STUB_LOGIN_EXIT !== undefined) {
        process.stderr.write('Last error line\n', () => process.exit(Number(env.STUB_LOGIN_EXIT)))
      }
    }
    if (env.STUB_LOGIN_CLOSE_STDIN === '1') closeSync(0)
    if (env.STUB_LOGIN_INTERLEAVE === '1') {
      const split = output.indexOf('https:') + 12
      stream.write(output.slice(0, split))
      other.write('other stream\n')
      stream.write(output.slice(split), written)
    } else stream.write(output, written)
  }
  if (env.STUB_LOGIN_CHILD === '1') {
    const child = spawn(
      process.execPath,
      [
        '-e',
        "process.on('SIGTERM', () => {}); process.stdout.write('child:' + process.pid + '\\n'); process.send('ready'); setInterval(() => {}, 1000)"
      ],
      { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] }
    )
    child.once('message', () => {
      child.disconnect()
      print()
    })
  } else print()
  if (kind === 'claude' && env.STUB_LOGIN_CLOSE_STDIN !== '1') {
    let input = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => {
      input += chunk
      if (!input.includes('\n')) return
      const line = input.split('\n')[0]
      if (line === 'ok#state') {
        writeFileSync(
          join(env.CLAUDE_CONFIG_DIR, '.stub-status.json'),
          '{"loggedIn":true,"email":"a@x.test"}'
        )
        process.stdout.write('Login successful.\n', () => process.exit(0))
      } else if (line.includes('#')) {
        process.stderr.write(`Login failed: That code wasn't accepted: ${line}\n`, () =>
          process.exit(1)
        )
      }
      input = ''
    })
  }
}
