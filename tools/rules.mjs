import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const root = 'src/sim/'
const sources = readdirSync(root, { recursive: true })
  .map((f) => f.replaceAll('\\', '/'))
  .filter((f) => f.endsWith('.ts'))
  .sort()
const data = {
  version: 1,
  units: 1000000,
  files: Object.fromEntries(
    sources.map((f) => [
      f,
      createHash('sha256')
        .update(readFileSync(root + f, 'utf8').replaceAll('\r\n', '\n'))
        .digest('hex'),
    ]),
  ),
}
const json = JSON.stringify(data, null, 2) + '\n'
if (process.argv.includes('--update')) writeFileSync('spec/balance.json', json)
else if (readFileSync('spec/balance.json', 'utf8').replaceAll('\r\n', '\n') !== json)
  throw Error(
    'Simulation changed. Review compatibility and update rule manifest with node tools/rules.mjs --update.',
  )
