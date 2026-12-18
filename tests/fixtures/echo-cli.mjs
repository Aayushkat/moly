// A fake program that shows how it was started: argv[1], each argument on its own line, then, when
// ECHO_ENV names variables (comma-separated, or '*' for all), `--env--` and NAME=value for each one set.
const { env } = process
const lines = process.argv.slice(1)
if (env.ECHO_ENV) {
  const names = env.ECHO_ENV === '*' ? Object.keys(env) : env.ECHO_ENV.split(',')
  lines.push(
    '--env--',
    ...names.filter((name) => name in env).map((name) => `${name}=${env[name]}`)
  )
}
process.stdout.write(lines.map((line) => `${line}\n`).join(''))
