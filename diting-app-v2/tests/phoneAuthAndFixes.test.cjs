const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')
const { parse, compileScript } = require('@vue/compiler-sfc')

const SRC = path.join(__dirname, '../src')

function transpile(source, filename) {
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText
}

function makeJwt(payload) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64')
    .replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `${encode({ alg: 'HS384', typ: 'JWT' })}.${encode(payload)}.sig`
}

function loadTsModule(rel, deps = {}, globals = {}) {
  const filename = path.join(SRC, rel)
  const source = fs.readFileSync(filename, 'utf8').replace('import.meta.env.VITE_BASE_URL', "''")
  const exports = {}
  vm.runInNewContext(transpile(source, filename), {
    exports,
    require: name => deps[name] ?? {},
    ...globals,
  }, { filename })
  return exports
}

function mountSfc(rel, options = {}) {
  const filename = path.join(SRC, rel)
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor, errors } = parse(source, { filename })
  assert.equal(errors.length, 0, `${rel} parse failed`)
  const script = compileScript(descriptor, { id: rel })
  const hooks = {}
  const nav = []
  const toasts = []
  const exports = {}
  const uni = {
    navigateTo: o => nav.push(`nav:${o.url}`),
    switchTab: o => nav.push(`tab:${o.url}`),
    redirectTo: o => nav.push(`redirect:${o.url}`),
    navigateBack: (o) => {
      nav.push('back')
      if (options.failBack) {
        o?.fail?.()
      }
    },
    showToast: o => toasts.push(o),
    setClipboardData: o => o.success?.(),
    setNavigationBarTitle() {},
    ...options.uni,
  }
  const deps = {
    'vue': { ...vue, onUnmounted: cb => { hooks.onUnmounted = cb } },
    '@dcloudio/uni-app': Object.fromEntries(
      ['onLoad', 'onShow', 'onHide', 'onUnload', 'onShareAppMessage'].map(name => [name, cb => { hooks[name] = cb }]),
    ),
    ...options.deps,
  }
  vm.runInNewContext(transpile(script.content, filename), {
    exports,
    uni,
    console,
    window: options.window,
    getCurrentPages: () => options.pages ?? [{}, {}],
    setTimeout: options.setTimeout ?? setTimeout,
    clearTimeout: options.clearTimeout ?? clearTimeout,
    require: name => deps[name] ?? {},
  }, { filename })
  const state = exports.default.setup(options.props ?? {}, {
    expose() {},
    emit: options.emit ?? (() => {}),
  })
  return { state, hooks, nav, toasts, uni }
}

function createApiClient(options = {}) {
  let token = options.token ?? 'tok'
  let unauthorized = 0
  let phoneAuth = 0
  const calls = []
  const modules = new Map()
  const uni = {
    request(req) {
      calls.push(req)
      Promise.resolve()
        .then(() => options.respond?.(req) ?? { code: 0, message: 'ok', data: null })
        .then(data => req.success({ statusCode: options.statusCode ?? 200, data }))
        .catch(err => req.fail({ errMsg: err.message }))
    },
    getFileSystemManager: () => ({
      readFile: options.readFile ?? (o => o.success({ data: new Uint8Array(0).buffer })),
    }),
  }
  function load(name, parent = '') {
    if (name === '@/utils/authToken') {
      return { getToken: () => token, clearToken: () => { token = '' } }
    }
    const file = name.startsWith('@/')
      ? path.resolve(SRC, `${name.slice(2)}.ts`)
      : path.resolve(path.dirname(parent), `${name}.ts`)
    if (modules.has(file)) {
      return modules.get(file)
    }
    const exports = {}
    modules.set(file, exports)
    const source = fs.readFileSync(file, 'utf8').replace('import.meta.env.VITE_BASE_URL', "''")
    vm.runInNewContext(transpile(source, file), {
      exports,
      uni,
      require: dep => load(dep, file),
      ...options.globals,
    }, { filename: file })
    return exports
  }
  const request = load('@/api/request')
  request.onUnauthorized(() => { unauthorized++ })
  request.onPhoneAuthRequired(() => { phoneAuth++ })
  return {
    load,
    calls,
    setToken: (value) => { token = value },
    get unauthorized() { return unauthorized },
    get phoneAuth() { return phoneAuth },
  }
}

test('phone-auth：暂不授权调用 dismissPhoneAuth 并离开页面', () => {
  let dismissed = 0
  const m = mountSfc('pages/phone-auth/index.vue', {
    deps: {
      '@/stores/user': { useUserStore: () => ({ token: 'tok', dismissPhoneAuth: () => { dismissed++ } }) },
      '@/api/points': { fetchPoints: async () => ({ phoneRegisterReward: 50 }) },
      '@/utils/errors': { messageOf: e => e.message },
      '@/utils/jwt': loadTsModule('utils/jwt.ts'),
      '@/utils/share': { useShareContent: () => () => ({}) },
    },
  })
  m.state.dismissAndBrowse()
  assert.equal(dismissed, 1)
  assert.deepEqual(m.nav, ['back'])
})

test('phone-auth：过期 token 在 onLoad/submitPhoneCode 触发 ensureLogin；loadReward 去重；跳转定时器在 onHide/onUnload 清理', async () => {
  const validJwt = makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 })
  const expiredJwt = makeJwt({ exp: 1 })
  let ensureCalls = 0
  let rewardCalls = 0
  let bindCalls = 0
  let timerId = 0
  const clearedTimers = []
  const store = {
    token: expiredJwt,
    ensureLogin: async () => {
      ensureCalls++
      store.token = validJwt
      return true
    },
    bindPhone: async () => {
      bindCalls++
      return { id: 1, phoneBound: true, needPhoneAuth: false }
    },
  }
  const m = mountSfc('pages/phone-auth/index.vue', {
    deps: {
      '@/stores/user': { useUserStore: () => store },
      '@/api/points': {
        fetchPoints: async () => {
          rewardCalls++
          return { phoneRegisterReward: 50 }
        },
      },
      '@/utils/errors': { messageOf: e => e.message },
      '@/utils/jwt': loadTsModule('utils/jwt.ts'),
      '@/utils/share': { useShareContent: () => () => ({}) },
    },
    setTimeout: () => {
      timerId += 1
      return timerId
    },
    clearTimeout: id => clearedTimers.push(id),
  })

  await m.hooks.onLoad()
  m.hooks.onShow()
  assert.equal(ensureCalls, 1)
  assert.equal(rewardCalls, 1)

  // 提交前若 token 再次过期应先续登
  store.token = expiredJwt
  await m.state.submitPhoneCode('code-123')
  assert.equal(ensureCalls, 2)
  assert.equal(bindCalls, 1)
  assert.equal(timerId, 1)

  m.hooks.onHide()
  assert.deepEqual(clearedTimers, [1])

  // 再触发一次提交后 onUnload 同样会清理定时器
  await m.state.submitPhoneCode('code-456')
  m.hooks.onUnload()
  assert.deepEqual(clearedTimers, [1, 2])
})

test('report/detail：手机号授权返回后 onShow 自动补拉；首轮轮询即终态补拉正式报告与资产；导出确认前防连点', async () => {
  let fetchReportCalls = 0
  let fetchAssetsCalls = 0
  let fetchPointsCalls = 0
  let pollRun = null
  let resolvePoints
  const store = {
    token: 'tok',
    userInfo: { id: 1, needPhoneAuth: true },
    needsPhoneAuth: true,
    routeToPhoneAuth() {},
    ensureLogin: async () => true,
  }
  const m = mountSfc('pages/report/detail.vue', {
    deps: {
      '@/stores/user': { useUserStore: () => store },
      '@/utils/h5Auth': { requireH5Login: () => true },
      '@/utils/share': { useShareContent: () => () => ({}) },
      '@/utils/platform': { IS_H5: false },
      '@/utils/format': { formatDateTime: s => s, formatDate: s => s },
      '@/utils/reportNotes': { displayViolationNote: s => s },
      '@/utils/errors': { messageOf: e => e?.message ?? 'err' },
      '@/utils/zip': { createZip: () => new Uint8Array() },
      '@/utils/polling': {
        createPolling: ({ run }) => {
          pollRun = run
          return { start() {}, stop() {} }
        },
        needsPolling: s => s === 'PROCESSING',
      },
      '@/utils/taskStatus': {
        needsPolling: s => s === 'PROCESSING',
        statusLabel: s => s,
        statusHint: () => '',
      },
      '@/utils/reportPresentation': {
        reportPresentation: (rep, status) => ({ published: Boolean(rep) && (status === 'COMPLETED' || rep.taskStatus === 'COMPLETED'), state: status }),
      },
      '@/api/request': { ApiError: class ApiError extends Error {}, isTokenExpiredCode: c => c === 401 },
      '@/api/points': {
        fetchPoints: () => {
          fetchPointsCalls++
          return new Promise((resolve) => {
            resolvePoints = () => resolve({ balance: 100, pdfDownloadCost: 5 })
          })
        },
      },
      '@/api/record': {
        fetchReport: async () => {
          fetchReportCalls++
          return {
            id: 7,
            taskStatus: 'COMPLETED',
            sentences: [],
            matches: [],
            speakerRoles: [],
            popupDecisions: [],
          }
        },
        fetchAssets: async () => {
          fetchAssetsCalls++
          return []
        },
        fetchTaskStatus: async () => ({ status: 'COMPLETED', durationSec: 12 }),
      },
    },
    uni: {
      showModal: o => o.success?.({ confirm: false }),
    },
  })

  await m.hooks.onLoad({ id: '7' })
  assert.equal(fetchReportCalls, 0)
  assert.equal(fetchAssetsCalls, 0)

  // 完成手机号授权后返回
  store.needsPhoneAuth = false
  store.userInfo.needPhoneAuth = false
  m.hooks.onShow()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(fetchReportCalls, 1)
  assert.equal(fetchAssetsCalls, 1)

  // 未发布时首轮轮询即终态应补拉报告与资产
  m.state.report.value = null
  const cont = await pollRun()
  assert.equal(cont, false)
  assert.equal(fetchReportCalls, 2)
  assert.equal(fetchAssetsCalls, 2)

  // 确认弹窗前置锁：两次连续导出只拉一次积分
  m.state.report.value = { id: 7, taskStatus: 'COMPLETED', sentences: [], matches: [], speakerRoles: [], popupDecisions: [] }
  m.state.taskStatus.value = 'COMPLETED'
  const beforePoints = fetchPointsCalls
  const p1 = m.state.exportReport(false)
  const p2 = m.state.exportReport(false)
  resolvePoints()
  await Promise.all([p1, p2])
  assert.equal(fetchPointsCalls - beforePoints, 1)
})

test('about：points 为 null 时显示占位且禁用签到；userInfo 为空时订阅状态用本地 override；copyInviteLink 区分 H5 与小程序', async () => {
  const clipboard = []
  const store = {
    token: 'tok',
    userInfo: null,
    needsPhoneAuth: false,
    shouldAutoPromptPhoneAuth: false,
    loadUserInfo: async () => {},
    setLogin() {},
    clear() {},
  }
  const makeAbout = isH5 => mountSfc('pages/about/index.vue', {
    window: { location: { origin: 'https://diting.example.cn' } },
    deps: {
      '@/stores/user': { useUserStore: () => store },
      '@/utils/platform': { IS_H5: isH5 },
      '@/utils/h5Auth': { requireH5Login: () => true },
      '@/utils/errors': { messageOf: e => e?.message ?? 'err' },
      '@/utils/format': { formatDateTime: s => s },
      '@/utils/deletionReceipt': { getDeletionReceipt: () => null },
      '@/utils/share': loadTsModule('utils/share.ts', {
        '@/stores/user': { useUserStore: () => store },
        '@/utils/referral': { getInviteCode: () => null, sharePath: (p, c) => (c ? `${p}?invite=${c}` : p) },
      }),
      '@/utils/referral': { sharePath: (p, c) => (c ? `${p}?invite=${c}` : p) },
      '@/api/request': { ApiError: class ApiError extends Error {} },
      '@/api/invite': { fetchInvite: async () => ({ inviteCode: 'INV99' }) },
      '@/api/points': {
        fetchPoints: async () => ({ balance: 10, expirySubscribeTemplateId: 'tmpl-1' }),
        checkin: async () => { throw new Error('should not checkin when null') },
        reportExpirySubscription: async () => null,
      },
    },
    uni: {
      setClipboardData: o => { clipboard.push(o.data); o.success?.() },
      requestSubscribeMessage: o => o.success?.({ 'tmpl-1': 'accept' }),
    },
  })

  const mp = makeAbout(false)
  assert.equal(mp.state.points.value, null)
  const aboutSource = fs.readFileSync(path.join(SRC, 'pages/about/index.vue'), 'utf8')
  assert.match(aboutSource, /points \? points\.balance : '—'/)
  assert.match(aboutSource, /v-if="!points"[\s\S]*?加载中…/)
  assert.match(aboutSource, /!points\.value \|\| points\.value\.checkedInToday/)

  mp.state.points.value = { balance: 10, expirySubscribeTemplateId: 'tmpl-1' }
  mp.state.subscribeExpiry()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(mp.state.expirySubscribedOverride.value, true)
  assert.equal(mp.state.isExpirySubscribed.value, true)

  // 小程序无邀请码且无 miniProgramPath 时拒绝复制
  mp.state.invite.value = { inviteCode: '' }
  mp.state.copyInviteLink()
  assert.equal(clipboard.length, 0)
  assert.match(mp.toasts.at(-1).title, /邀请链接暂不可用/)

  // 小程序有邀请码时生成 URL Scheme
  mp.state.invite.value = { inviteCode: 'MP123' }
  mp.state.copyInviteLink()
  assert.equal(clipboard.at(-1), 'weixin://dl/business/?appid=wxfa7745168137154b&path=pages/home/index&query=invite%3DMP123&env_version=release')

  // H5 优先用 h5InvitePath 并拼 origin
  const h5 = makeAbout(true)
  h5.state.invite.value = { inviteCode: 'H5123', h5InvitePath: '/invite/H5123' }
  h5.state.copyInviteLink()
  assert.equal(clipboard.at(-1), 'https://diting.example.cn/invite/H5123')
})

test('api/record：POPUP_SOURCE_PATTERNS 仅匹配肯定违规选项；非弹框保留 content；纯图片 audioAvailable=false；大非 JSON 文件不被解信封', async () => {
  const c = createApiClient({
    respond: req => req.url.endsWith('/11')
      ? ({
          code: 0,
          message: 'ok',
          data: {
            id: 11,
            status: 'COMPLETED',
            ocrText: '',
            transcriptSegments: [],
            qcResult: {
              violations: [
                { code: 'R1', name: '话术规则', source: '录音', sourceText: '相同文本', popupBasis: '不应替代', evidenceList: ['相同文本'] },
              ],
            },
          },
        })
      : ({
          code: 0,
          message: 'ok',
          data: {
            id: 10,
            status: 'COMPLETED',
            ocrText: '图片文字内容',
            transcriptSegments: [],
            qcResult: {
              violations: [
                { code: 'P1', name: '时间问题', source: '弹框', sourceText: '弹框P1=上午8点-晚上10点', popupBasis: '依据', evidenceList: ['弹框P1=上午8点-晚上10点'] },
                { code: 'P2', name: '次数问题', source: '弹框', sourceText: '弹框P2=超过6次', popupBasis: '超频依据', evidenceList: ['弹框P2=超过6次'] },
              ],
            },
          },
        }),
    readFile: o => o.success({ data: new Uint8Array(70 * 1024).fill(0x7B).buffer }),
  })
  const record = c.load('@/api/record')
  const report = await record.fetchReport(10, 'tok')
  assert.equal(report.audioAvailable, false)
  // 否定选项（合理时间段）不得被改写为「非合理时间段」
  assert.equal(report.matches[0].label, '弹框P1=上午8点-晚上10点')
  assert.equal(report.matches[0].content, '依据')
  // 肯定选项的证据文本正常转写
  assert.equal(report.matches[1].label, '弹框P2=超过6次')
  assert.equal(report.matches[1].content, '用户确认单日催收次数超过6次')

  // 非弹框匹配即使 sourceText 等于 evidenceList[0] 也保留 content（无 quotes 回退路径）
  const reportNoOcr = await record.fetchReport(11, 'tok')
  assert.equal(reportNoOcr.matches[0].content, '相同文本')

  // >64KB 非 PDF 文件不会被尝试 JSON.parse，而是报「导出接口未返回 PDF 文件」
  await assert.rejects(
    record.validateDownloadedPdf('/tmp/big.bin', 200, 'tok'),
    error => error.code === 500 && /未返回 PDF/.test(error.message),
  )
})

test('api/legal 与 api/agreement：拒绝路径穿越与危险 key', async () => {
  const c = createApiClient({ respond: () => ({ code: 0, message: 'ok', data: { key: 'ok', title: 't', content: 'c', updatedAt: '' } }) })
  const legal = c.load('@/api/legal')
  const agreement = c.load('@/api/agreement')
  for (const bad of ['', '../secret', 'a/b', 'a\\b', 'a?b=1', 'a#frag', 'a\u0000b']) {
    await assert.rejects(legal.fetchLegal(bad))
    await assert.rejects(agreement.fetchAgreementDetail(bad))
  }
  assert.equal(c.calls.length, 0)
})

test('api/request：空 token 不触发 onUnauthorized 或 onPhoneAuthRequired', () => {
  const c = createApiClient({ token: '' })
  const req = c.load('@/api/request')
  assert.throws(() => req.unwrapEnvelope({ code: 401, message: 'unauth', data: null }, 401, ''))
  assert.throws(() => req.unwrapEnvelope({ code: 403, message: 'need phone', data: null, errorCode: 'PHONE_AUTH_REQUIRED' }, 403, ''))
  assert.equal(c.unauthorized, 0)
  assert.equal(c.phoneAuth, 0)
})

test('utils/zip：Zip Slip 条目名被清理', () => {
  const { createZip } = loadTsModule('utils/zip.ts')
  const zipBytes = createZip([{ name: '../../etc/passwd', data: new Uint8Array([1, 2, 3]) }])
  const raw = Buffer.from(zipBytes).toString('utf8')
  assert.equal(raw.includes('..'), false)
  assert.equal(raw.includes('/'), false)
  assert.equal(raw.includes('etc_passwd'), true)
})

test('utils/jwt：decodeJwtUserId 拒绝空字符串和纯空白', () => {
  const { decodeJwtUserId } = loadTsModule('utils/jwt.ts')
  assert.equal(decodeJwtUserId(makeJwt({ user_id: '' })), null)
  assert.equal(decodeJwtUserId(makeJwt({ user_id: '   ' })), null)
  assert.equal(decodeJwtUserId(makeJwt({ payload: '42' })), 42)
})

test('utils/h5Auth：resume 参数经 encodeURIComponent 编码', () => {
  const nav = []
  const h5AuthSource = fs.readFileSync(path.join(SRC, 'utils/h5Auth.ts'), 'utf8')
    .replace(/^\s*\/\/ #ifdef H5\s*$/gm, '')
    .replace(/^\s*\/\/ #endif\s*$/gm, '')
  const exports = {}
  vm.runInNewContext(transpile(h5AuthSource, 'h5Auth.ts'), {
    exports,
    uni: { navigateTo: o => nav.push(o.url) },
    getCurrentPages: () => [{ route: 'pages/home/index' }],
    require: name => (name === '@/utils/jwt' ? loadTsModule('utils/jwt.ts') : {}),
  })
  assert.equal(exports.requireH5Login('', 'history', '/pages/report/detail?id=9&tab=issues'), false)
  assert.equal(nav[0], '/pages/login/index?returnTab=history&resume=%2Fpages%2Freport%2Fdetail%3Fid%3D9%26tab%3Dissues')
})

test('components/SentenceItem：重叠高亮区间合并且不丢失末尾文本', () => {
  const m = mountSfc('components/SentenceItem.vue', {
    props: {
      sentence: {
        id: 1,
        text: 'abcdefg',
        startMs: 0,
        highlights: [
          { start: 1, end: 4 },
          { start: 3, end: 5 },
        ],
      },
    },
    deps: {
      '@/components/RuleList.vue': {},
      '@/utils/format': { formatClock: () => '00:00' },
      '@/utils/reportNotes': { displaySentenceNote: s => s },
    },
  })
  assert.deepEqual(JSON.parse(JSON.stringify(m.state.parts.value)), [
    { text: 'a', hit: false },
    { text: 'bcde', hit: true },
    { text: 'fg', hit: false },
  ])
})

test('components/PointsTransactionsSheet：第 2 页加载失败保留已加载列表并显示底部错误', async () => {
  let pageCall = 0
  const m = mountSfc('components/PointsTransactionsSheet.vue', {
    props: { visible: true, token: 'tok' },
    deps: {
      '@/api/points': {
        fetchPointTransactions: async (_tok, page) => {
          pageCall++
          if (page === 0) {
            return { items: [{ id: 1, type: 'CHECKIN', amount: 5, createdAt: '2026-12-20 10:00:00' }], total: 2, page: 0 }
          }
          throw new Error('第 2 页失败')
        },
      },
      '@/utils/format': { formatDateTime: s => s },
      '@/utils/errors': { messageOf: e => e.message },
    },
  })
  await m.state.load(true)
  assert.equal(m.state.items.value.length, 1)
  await m.state.load(false)
  assert.equal(pageCall, 2)
  assert.equal(m.state.items.value.length, 1)
  assert.equal(m.state.errorText.value, '第 2 页失败')
})

test('pages/agreement：sanitizeRichHtml 剥离 script、on* 事件和 javascript: 协议', async () => {
  const m = mountSfc('pages/agreement/index.vue', {
    deps: {
      '@/api/agreement': {
        fetchAgreementDetail: async () => ({
          key: 'user-rules',
          title: '用户规则',
          version: '2026-12-25',
          contentHtml: '<p onclick="alert(1)">ok</p><script>alert(2)</script><a href="javascript:alert(3)">x</a>',
        }),
      },
      '@/utils/errors': { messageOf: e => e.message },
      '@/utils/share': { useShareContent: () => () => ({}) },
    },
  })
  await m.hooks.onLoad({ key: 'user-rules' })
  const html = m.state.safeHtml.value
  assert.doesNotMatch(html, /<script/i)
  assert.doesNotMatch(html, /onclick=/i)
  assert.doesNotMatch(html, /javascript:/i)
  assert.match(html, />ok</)
})
