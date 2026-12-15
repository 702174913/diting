const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')
const { parse, compileScript, compileTemplate } = require('@vue/compiler-sfc')
const { unref } = vue

const SRC = path.join(__dirname, '../src')

function transpile(source, filename) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText
}

function loadTs(rel) {
  const filename = path.join(SRC, rel)
  const exports = {}
  vm.runInNewContext(transpile(fs.readFileSync(filename, 'utf8'), filename), { exports }, { filename })
  return exports
}

class FakeApiError extends Error {
  constructor(code, message, symbol) {
    super(message)
    this.code = code
    this.symbol = symbol ?? null
  }
}

function makeJwt(payload) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64')
    .replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `${encode({ alg: 'HS384', typ: 'JWT' })}.${encode(payload)}.sig`
}

/** 装载真实 stores/user.ts，只替换网络、存储与 uni.login */
function loadUserStore(options = {}) {
  const calls = {
    loginByWechat: [],
    navigate: [],
    setToken: [],
    clearedToken: 0,
    clearedInvite: 0,
    loginProvider: null,
  }
  let token = options.token ?? ''
  let inviteCode = options.inviteCode ?? null
  let unauthorizedHandler = null

  const auth = {
    fetchUserInfo: async () => {
      throw new Error('not used in this test')
    },
    loginByWechat: async (code, invite) => {
      calls.loginByWechat.push([code, invite])
      if (options.loginError && (!options.loginErrorWhen || options.loginErrorWhen(code, invite))) {
        throw options.loginError
      }
      return options.loginResult ?? {
        token: 'wx-jwt',
        userInfo: { id: 7, username: 'wx_user', nickname: '微信用户' },
        isNewUser: false,
      }
    },
  }
  const referral = {
    getInviteCode: () => inviteCode,
    clearInviteCode: () => {
      if (inviteCode !== null) {
        calls.clearedInvite += 1
      }
      inviteCode = null
    },
  }
  const uni = {
    login(opts) {
      calls.loginProvider = opts.provider
      if (options.loginFail) {
        opts.fail?.({ errMsg: 'login:fail' })
      }
      else {
        opts.success?.({ code: options.code ?? 'wx-code-001' })
      }
    },
    navigateTo: opts => calls.navigate.push(opts.url),
    getStorageSync: () => '',
    setStorageSync() {},
    removeStorageSync() {},
  }
  const dependencies = {
    'pinia': { defineStore: (_id, setup) => () => setup() },
    'vue': vue,
    '@/api/auth': auth,
    '@/api/request': {
      ApiError: FakeApiError,
      onUnauthorized: (handler) => {
        unauthorizedHandler = handler
      },
    },
    '@/utils/authToken': {
      getToken: () => token,
      setToken: (value) => {
        token = value
        calls.setToken.push(value)
      },
      clearToken: () => {
        calls.clearedToken += 1
        token = ''
      },
    },
    '@/utils/h5Auth': { redirectAfterUnauthorized() {} },
    '@/utils/jwt': loadTs('utils/jwt.ts'),
    '@/utils/referral': referral,
  }

  const filename = path.join(SRC, 'stores/user.ts')
  const exports = {}
  vm.runInNewContext(transpile(fs.readFileSync(filename, 'utf8'), filename), {
    exports,
    uni,
    require: name => dependencies[name] ?? {},
  }, { filename })
  return {
    store: exports.useUserStore(),
    calls,
    triggerUnauthorized: () => unauthorizedHandler?.(),
    get token() { return token },
    get inviteCode() { return inviteCode },
  }
}

test('微信登录：wx.login 的 code 与分享归因一起提交，成功后保存登录态并清除归因', async () => {
  const h = loadUserStore({ code: '081xYz000abcde1', inviteCode: 'DW3PTC4V' })
  const result = await h.store.loginWithWechat()
  assert.equal(h.calls.loginProvider, 'weixin')
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.loginByWechat)), [['081xYz000abcde1', 'DW3PTC4V']])
  assert.equal(result.token, 'wx-jwt')
  assert.equal(unref(h.store.token), 'wx-jwt')
  assert.equal(unref(h.store.userInfo).nickname, '微信用户')
  assert.deepEqual(h.calls.setToken, ['wx-jwt'])
  assert.equal(h.calls.clearedInvite, 1)
  assert.equal(h.inviteCode, null)
})

test('微信登录：显式清空邀请码时不回退旧归因；直接调用失败时保留归因与登录态', async () => {
  const emptyInvite = loadUserStore({ inviteCode: 'DW3PTC4V' })
  await emptyInvite.store.loginWithWechat('')
  assert.deepEqual(JSON.parse(JSON.stringify(emptyInvite.calls.loginByWechat)), [['wx-code-001', null]])

  const invalidInvite = loadUserStore({
    inviteCode: 'BADCODE1',
    loginError: new FakeApiError(400, '邀请码无效'),
  })
  await assert.rejects(
    invalidInvite.store.loginWithWechat(),
    error => error.code === 400 && error.message === '邀请码无效',
  )
  assert.equal(unref(invalidInvite.store.token), '')
  assert.equal(invalidInvite.calls.setToken.length, 0)
  assert.equal(invalidInvite.calls.clearedInvite, 0)
  assert.equal(invalidInvite.inviteCode, 'BADCODE1')
})

test('微信登录：uni.login 失败或未返回 code 时给出可恢复提示且不请求后端', async () => {
  const failed = loadUserStore({ loginFail: true })
  await assert.rejects(
    failed.store.loginWithWechat(),
    error => error instanceof FakeApiError && error.code === 400 && error.message === '微信授权失败，请重试',
  )
  assert.equal(failed.calls.loginByWechat.length, 0)

  const noCode = loadUserStore({ code: '' })
  await assert.rejects(
    noCode.store.loginWithWechat(),
    error => error instanceof FakeApiError && error.code === 400 && /未取得微信登录凭证/.test(error.message),
  )
  assert.equal(noCode.calls.loginByWechat.length, 0)
  assert.equal(unref(noCode.store.token), '')
})

test('ensureLogin：无登录态/过期 token 静默微信登录并带邀请码；失败不跳登录页', async () => {
  // 无 exp 的非标准 token 不判过期，已有 token 直接放行
  const saved = loadUserStore({ token: 'existing-jwt' })
  assert.equal(await saved.store.ensureLogin(), true)
  assert.equal(saved.calls.loginByWechat.length, 0)
  assert.deepEqual(saved.calls.navigate, [])

  const validJwt = makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 })
  const valid = loadUserStore({ token: validJwt })
  assert.equal(await valid.store.ensureLogin(), true)
  assert.equal(valid.calls.loginByWechat.length, 0)

  // 登录过期：清掉旧 token 后静默重登，并带上分享归因的邀请码
  const expired = loadUserStore({
    token: makeJwt({ exp: 1 }),
    code: 'wx-code-refresh',
    inviteCode: 'DW3PTC4V',
  })
  assert.equal(await expired.store.ensureLogin(), true)
  assert.equal(expired.calls.clearedToken, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(expired.calls.loginByWechat)), [['wx-code-refresh', 'DW3PTC4V']])
  assert.equal(unref(expired.store.token), 'wx-jwt')

  const fresh = loadUserStore({ code: 'wx-code-silent' })
  assert.equal(await fresh.store.ensureLogin(), true)
  assert.equal(unref(fresh.store.token), 'wx-jwt')
  assert.deepEqual(fresh.calls.loginByWechat.map(call => call[0]), ['wx-code-silent'])

  const failed = loadUserStore({ loginError: new FakeApiError(400, '邀请码无效') })
  assert.equal(await failed.store.ensureLogin(), false)
  assert.deepEqual(failed.calls.navigate, [])
  assert.equal(unref(failed.store.token), '')
})

test('ensureLogin：本地归因邀请码无效时自动清除并重试一次，不把静默登录卡死', async () => {
  const h = loadUserStore({
    inviteCode: 'BADCODE1',
    code: 'wx-code-retry',
    loginError: new FakeApiError(400, '邀请码无效'),
    loginErrorWhen: (_code, invite) => invite === 'BADCODE1',
  })
  assert.equal(await h.store.ensureLogin(), true)
  assert.deepEqual(
    JSON.parse(JSON.stringify(h.calls.loginByWechat)),
    [['wx-code-retry', 'BADCODE1'], ['wx-code-retry', null]],
  )
  assert.equal(h.calls.clearedInvite, 1)
  assert.equal(unref(h.store.token), 'wx-jwt')
})

function compileSfc(rel, id) {
  const filename = path.join(SRC, rel)
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor, errors } = parse(source, { filename })
  assert.equal(errors.length, 0, `${rel} parse failed`)
  const script = compileScript(descriptor, { id })
  const template = compileTemplate({
    source: descriptor.template.content,
    filename,
    id,
    compilerOptions: { bindingMetadata: script.bindings },
  })
  assert.equal(template.errors.length, 0, `${rel} template compile failed`)
  return { filename, script, template: descriptor.template.content, source }
}

test('微信小程序不再展示登录页：账号密码表单保留给 H5，登录路由仅 H5 编译', () => {
  const sheet = compileSfc('components/AccountLoginSheet.vue', 'login-h5-only')
  assert.match(sheet.template, /auth-input-username/)
  assert.match(sheet.template, /auth-input-password/)
  assert.match(sheet.template, /auth-input-phone/)
  assert.match(sheet.template, /auth-input-invite/)
  assert.match(sheet.template, /账号密码登录/)
  assert.doesNotMatch(sheet.template, /微信一键登录|auth-input-wechat-invite|submitWechat/)
  assert.doesNotMatch(sheet.source, /loginWithWechat|loginByWechat/)

  const pagesRaw = fs.readFileSync(path.join(SRC, 'pages.json'), 'utf8')
  const loginIndex = pagesRaw.indexOf('"path": "pages/login/index"')
  assert.ok(loginIndex > 0)
  const ifdefStart = pagesRaw.lastIndexOf('// #ifdef H5', loginIndex)
  const endif = pagesRaw.indexOf('// #endif', loginIndex)
  assert.ok(ifdefStart > 0 && endif > loginIndex)
  assert.doesNotMatch(pagesRaw.slice(ifdefStart, endif), /#ifndef H5/)
  const pages = JSON.parse(pagesRaw.replace(/^\s*\/\/.*$/gm, ''))
  assert.ok(pages.pages.some(page => page.path === 'pages/login/index'))
})

test('H5 登录门禁：token 过期时按未登录跳账号密码登录页，有效 token 放行', () => {
  const filename = path.join(SRC, 'utils/h5Auth.ts')
  const navigations = []
  const exports = {}
  vm.runInNewContext(transpile(fs.readFileSync(filename, 'utf8'), filename), {
    exports,
    uni: { navigateTo: opts => navigations.push(opts.url) },
    getCurrentPages: () => [{ route: 'pages/home/index' }],
    require: name => (name === '@/utils/jwt' ? loadTs('utils/jwt.ts') : {}),
  }, { filename })

  assert.equal(exports.requireH5Login(makeJwt({ exp: 1 }), 'home'), false)
  assert.deepEqual(navigations, ['/pages/login/index?returnTab=home'])
  const valid = makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 })
  assert.equal(exports.requireH5Login(valid, 'home'), true)
  assert.equal(navigations.length, 1)
})

test('平台常量：源码未预处理时按非 H5 处理，H5 由条件编译置为 true', () => {
  const platform = loadTs('utils/platform.ts')
  assert.equal(platform.IS_H5, false)
  const source = fs.readFileSync(path.join(SRC, 'utils/platform.ts'), 'utf8')
  assert.match(source, /#ifndef H5[\s\S]*h5 = false/)
})

test('安心页的修改密码入口只在 H5 展示，非 H5 退出文案不提示输入账号密码', () => {
  const source = fs.readFileSync(path.join(SRC, 'pages/about/index.vue'), 'utf8')
  const passwordIndex = source.indexOf('修改密码')
  assert.ok(passwordIndex > 0)
  const before = source.lastIndexOf('<!-- #ifdef H5 -->', passwordIndex)
  const after = source.indexOf('<!-- #endif -->', passwordIndex)
  assert.ok(before > 0 && after > before)
  assert.doesNotMatch(source.slice(before, after), /<!-- #ifndef H5 -->/)

  const hintStart = source.indexOf('function logoutHint()')
  const hintBlock = source.slice(hintStart, source.indexOf('function confirmLogout()', hintStart))
  assert.match(hintBlock, /#ifdef H5[\s\S]*重新输入账号密码登录/)
  assert.match(hintBlock, /#ifndef H5[\s\S]*退出后需要重新登录/)
})
