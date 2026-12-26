// Rebuild the production dependency notices after lockfile changes.
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const result = [
  'Genesis • Third-party dependency licenses and notices',
  'This file covers the runtime dependencies in the npm lockfile.',
]
for (const [folder, pkg] of Object.entries(packages)) {
  if (!folder || pkg.dev || pkg.optional) continue
  result.push('='.repeat(72) + '\n' + folder.slice(13) + ' ' + pkg.version + ' (' + pkg.license + ')')
  const names = readdirSync(folder, { withFileTypes: true })
    .filter((x) => x.isFile() && /^(licen[sc]e|notice|copyright)/i.test(x.name))
    .map((x) => x.name)
    .sort()
  if (folder === 'node_modules/echarts') names.push('licenses/LICENSE-d3')
  if (!names.length) throw Error('Missing license for ' + folder)
  for (const name of names) result.push(readFileSync(folder + '/' + name, 'utf8').trimEnd())
}
mkdirSync('public', { recursive: true })
writeFileSync('public/NOTICE.txt', result.join('\n\n').replace(/[ \t]*\r?\n/g, '\n') + '\n')
