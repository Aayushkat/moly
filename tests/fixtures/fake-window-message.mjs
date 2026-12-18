if (process.argv.includes('--fail')) process.exit(1)
process.stdout.write('OK\n')
process.stderr.write('Discarded diagnostic\n')
