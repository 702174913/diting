const { readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const process = require('node:process')

const manifestPath = path.resolve(__dirname, '../src/manifest.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

const current = String(manifest.versionName || '1.0.0').trim()
const match = current.match(/^(\d+)\.(\d+)\.(\d+)$/)
if (!match) {
  throw new Error(`无法解析当前 versionName: ${current}`)
}

const args = process.argv.slice(2)
if (args.includes('--show')) {
  process.stdout.write(`${current}\n`)
  process.exit(0)
}

let [, major, minor, patch] = match.map(Number)
if (args.includes('--major')) {
  major += 1
  minor = 0
  patch = 0
}
else if (args.includes('--minor')) {
  minor += 1
  patch = 0
}
else {
  patch += 1
}

const nextVersion = `${major}.${minor}.${patch}`
const nextCode = String((Number.parseInt(String(manifest.versionCode || '100'), 10) || 100) + 1)

manifest.versionName = nextVersion
manifest.versionCode = nextCode

writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
process.stdout.write(`${nextVersion}\n`)
