// A fake vendor installer. argv[2] picks how it ends:
// ok — prints progress and exits 0; fail — prints, writes a reason to stderr and exits 1;
// flood — writes over 1 MiB ending in an invalid UTF-8 byte and a last line, then exits 0;
// hang — writes its pid to the file at argv[3] and never ends.
import { writeFileSync } from 'node:fs'

const [mode, pidFile] = process.argv.slice(2)
if (mode === 'ok') {
  process.stdout.write('Downloading…\nInstalled\n')
} else if (mode === 'fail') {
  process.stdout.write('Downloading…\n')
  process.stderr.write('Some warning\nDisk is full\n')
  process.exitCode = 1
} else if (mode === 'flood') {
  process.stdout.write('x'.repeat(1024 * 1024))
  process.stdout.write(Buffer.from([0xff, 0x0a]))
  process.stdout.write('end\n')
} else if (mode === 'hang') {
  writeFileSync(pidFile, String(process.pid))
  setInterval(() => {}, 60_000)
}
