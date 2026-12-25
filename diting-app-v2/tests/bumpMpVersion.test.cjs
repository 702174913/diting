const test = require('node:test')
const assert = require('node:assert/strict')
const { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const os = require('node:os')
const path = require('node:path')
const process = require('node:process')

const scriptSrc = path.resolve(__dirname, '../scripts/bump-mp-version.cjs')

function withTempProject(manifest, fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'diting-bump-'))
  try {
    mkdirSync(path.join(dir, 'scripts'), { recursive: true })
    mkdirSync(path.join(dir, 'src'), { recursive: true })
    const scriptDst = path.join(dir, 'scripts/bump-mp-version.cjs')
    const manifestPath = path.join(dir, 'src/manifest.json')
    copyFileSync(scriptSrc, scriptDst)
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
    const run = (...args) => spawnSync(process.execPath, [scriptDst, ...args], { cwd: dir, encoding: 'utf8' })
    const read = () => JSON.parse(readFileSync(manifestPath, 'utf8'))
    fn({ run, read })
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('bump-mp-version：--show 只输出当前版本且不改写 manifest', () => {
  withTempProject({ versionName: '1.2.3', versionCode: '105' }, ({ run, read }) => {
    const res = run('--show')
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.stdout.trim(), '1.2.3')
    assert.deepEqual(read(), { versionName: '1.2.3', versionCode: '105' })
  })
})

test('bump-mp-version：默认 patch、--minor、--major 均递增 versionCode', () => {
  withTempProject({ versionName: '1.2.3', versionCode: '105' }, ({ run, read }) => {
    let res = run()
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.stdout.trim(), '1.2.4')
    assert.deepEqual(read(), { versionName: '1.2.4', versionCode: '106' })

    res = run('--minor')
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.stdout.trim(), '1.3.0')
    assert.deepEqual(read(), { versionName: '1.3.0', versionCode: '107' })

    res = run('--major')
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.stdout.trim(), '2.0.0')
    assert.deepEqual(read(), { versionName: '2.0.0', versionCode: '108' })
  })
})

test('bump-mp-version：非法 versionName 时报错退出', () => {
  withTempProject({ versionName: '1.0', versionCode: '100' }, ({ run }) => {
    const res = run('--show')
    assert.notEqual(res.status, 0)
    assert.match(res.stderr, /无法解析当前 versionName/)
  })
})
