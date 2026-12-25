const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const SRC = path.join(__dirname, '../src')

function loadReferral(storage = {}) {
  const filename = path.join(SRC, 'utils/referral.ts')
  const exports = {}
  const uni = {
    getStorageSync: key => storage[key] ?? '',
    setStorageSync: (key, value) => {
      storage[key] = value
    },
    removeStorageSync: (key) => {
      delete storage[key]
    },
  }
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  vm.runInNewContext(code, { exports, uni }, { filename })
  return { referral: exports, storage }
}

test('分享进入接住合法邀请码，脏参数不覆盖已有归因', () => {
  const { referral, storage } = loadReferral()
  referral.captureParentUserId({ invite: 'DW3PTC4V' })
  assert.equal(storage.diting_invite_code, 'DW3PTC4V')
  assert.equal(referral.getInviteCode(), 'DW3PTC4V')

  referral.captureParentUserId({ invite: '非法!码' })
  referral.captureParentUserId({ invite: 42 })
  referral.captureParentUserId({})
  assert.equal(referral.getInviteCode(), 'DW3PTC4V')

  referral.clearInviteCode()
  assert.equal(referral.getInviteCode(), null)
  assert.equal(storage.diting_invite_code, undefined)
})

test('分享路径带上邀请码，没有邀请码时原样返回', () => {
  const { referral } = loadReferral()
  assert.equal(referral.sharePath('/pages/home/index', 'VXDDKK25'), '/pages/home/index?invite=VXDDKK25')
  assert.equal(referral.sharePath('/pages/home/index?id=1', 'VXDDKK25'), '/pages/home/index?id=1&invite=VXDDKK25')
  assert.equal(referral.sharePath('/pages/home/index', ''), '/pages/home/index')
})

test('邀请链接生成微信明文 URL Scheme，path 与 query 拆分并编码', () => {
  const filename = path.join(SRC, 'utils/share.ts')
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, {
    exports,
    require: (id) => {
      if (id === '@/stores/user') {
        return { useUserStore: () => ({ token: '', userInfo: null }) }
      }
      return {}
    },
  }, { filename })

  assert.equal(
    exports.buildWechatUrlScheme('/pages/home/index?invite=DW3PTC4V'),
    'weixin://dl/business/?appid=wxfa7745168137154b&path=pages/home/index&query=invite%3DDW3PTC4V&env_version=release',
  )
  assert.equal(
    exports.buildWechatUrlScheme('pages/home/index?id=1&invite=DW3PTC4V', { envVersion: 'trial' }),
    'weixin://dl/business/?appid=wxfa7745168137154b&path=pages/home/index&query=id%3D1%26invite%3DDW3PTC4V&env_version=trial',
  )
  assert.equal(
    exports.buildWechatUrlScheme('/pages/home/index?invite=DW3PTC4V#section'),
    'weixin://dl/business/?appid=wxfa7745168137154b&path=pages/home/index&query=invite%3DDW3PTC4V&env_version=release',
  )
})

test('分享页在页面源码里直接注册 onShareAppMessage（小程序编译期按源码识别）', () => {
  const pages = [
    'pages/home/index.vue',
    'pages/consent/index.vue',
    'pages/upload/index.vue',
    'pages/history/index.vue',
    'pages/about/index.vue',
    'pages/report/detail.vue',
    'pages/welcome/index.vue',
    'pages/login/index.vue',
    'pages/phone-auth/index.vue',
    'pages/agreement/index.vue',
    'pages/privacy/index.vue',
  ]
  for (const page of pages) {
    const source = fs.readFileSync(path.join(SRC, page), 'utf8')
    assert.match(source, /onShareAppMessage\(useShareContent\(/, `${page} 未直接注册 onShareAppMessage`)
  }
})

test('已登录用户分享只带自己的邀请码，不回退为他人归因码', () => {
  const { referral } = loadReferral({ diting_invite_code: 'OTHER999' })
  const filename = path.join(SRC, 'utils/share.ts')
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const userState = { token: 'jwt-1', userInfo: null }
  const exports = {}
  vm.runInNewContext(code, {
    exports,
    require: (id) => {
      if (id === '@/stores/user') {
        return { useUserStore: () => userState }
      }
      if (id === '@/utils/referral') {
        return referral
      }
      return {}
    },
  }, { filename })

  const share = exports.useShareContent('/pages/home/index', '递听')
  assert.equal(share().path, '/pages/home/index')

  userState.userInfo = { inviteCode: 'MYCODE88' }
  assert.equal(share().path, '/pages/home/index?invite=MYCODE88')

  userState.token = ''
  userState.userInfo = null
  assert.equal(share().path, '/pages/home/index?invite=OTHER999')
})
