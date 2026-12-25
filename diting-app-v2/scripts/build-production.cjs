const { readFileSync, writeFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const net = require('node:net')
const path = require('node:path')
const process = require('node:process')
const { loadEnv } = require('vite')

const root = path.resolve(__dirname, '..')
const platform = process.argv[2]
if (!['h5', 'mp-weixin'].includes(platform)) {
  throw new Error('仅支持显式 h5 / mp-weixin 生产构建')
}
// DITING_* 只从本地未入库的 env 文件兜底读取；process.env 显式设置时优先（CI/命令行导出仍可用）。
const env = loadEnv('production', root, ['VITE_', 'DITING_'])
const base = (process.env.VITE_BASE_URL || env.VITE_BASE_URL || '').trim()
let url
try {
  url = new URL(base)
}
catch {
  throw new Error('生产构建必须设置完整的 VITE_BASE_URL（https://真实业务域名）')
}
const hostname = url.hostname.replace(/^\[|\]$/g, '')
if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
  || !hostname || net.isIP(hostname) !== 0
  || /(?:^|\.)example\.(?:com|org|net)$|(?:^|\.)invalid$|localhost/i.test(hostname)) {
  throw new Error('生产接口地址必须是 HTTPS 真实业务域名，不能使用 HTTP、裸 IP、示例/.invalid/本地域名或带凭据的 URL')
}
if (platform === 'mp-weixin' && url.pathname !== '/') {
  throw new Error('小程序接口基础地址仅允许源站，不要带路径')
}
const manifestPath = path.join(root, 'src/manifest.json')
const original = readFileSync(manifestPath, 'utf8')
let manifest
try {
  manifest = JSON.parse(original)
}
catch {
  throw new Error('生产构建缺少有效的 src/manifest.json')
}
const wechatAppId = (process.env.DITING_WECHAT_APPID ?? env.DITING_WECHAT_APPID ?? '').trim()
const uniAppId = (process.env.DITING_UNI_APP_ID ?? env.DITING_UNI_APP_ID ?? '').trim()
if (platform === 'mp-weixin' && !/^wx[a-f0-9]{16}$/i.test(wechatAppId)) {
  throw new Error('微信小程序生产构建必须设置真实的 DITING_WECHAT_APPID（wx + 16位十六进制）')
}
if (platform === 'mp-weixin' && !/^__UNI__[a-f0-9]{7,}$/i.test(uniAppId)) {
  throw new Error('微信小程序生产构建必须设置真实的 DITING_UNI_APP_ID')
}
if (process.argv.includes('--validate-only')) {
  process.stdout.write('生产构建配置格式校验通过（未联系域名，也未编译或验收小程序）\n')
  process.exit(0)
}
const envForBuild = {
  ...process.env,
  VITE_BASE_URL: base,
  ...(wechatAppId ? { VITE_WECHAT_APPID: wechatAppId } : {}),
}
let manifestDirty = false
function restoreManifest() {
  if (!manifestDirty)
    return
  manifestDirty = false
  writeFileSync(manifestPath, original)
}
const onSigint = () => {
  restoreManifest()
  process.exit(130)
}
const onSigterm = () => {
  restoreManifest()
  process.exit(143)
}
if (platform === 'mp-weixin') {
  manifest.appid = uniAppId
  manifest['mp-weixin'].appid = wechatAppId
  // 构建工具只从 manifest.json 读取微信 appid；构建结束或收到中断信号即恢复源文件。
  manifestDirty = true
  process.on('SIGINT', onSigint)
  process.on('SIGTERM', onSigterm)
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
}
try {
  const isWindows = process.platform === 'win32'
  const uni = path.join(root, 'node_modules/.bin', isWindows ? 'uni.CMD' : 'uni')
  const args = platform === 'mp-weixin' ? ['build', '-p', 'mp-weixin'] : ['build']
  const result = spawnSync(uni, args, { cwd: root, env: envForBuild, stdio: 'inherit', shell: isWindows })
  if (result.error)
    throw result.error
  process.exitCode = result.status ?? 1
}
finally {
  process.off('SIGINT', onSigint)
  process.off('SIGTERM', onSigterm)
  restoreManifest()
}
