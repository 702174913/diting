const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')
const { parse, compileScript, compileTemplate } = require('@vue/compiler-sfc')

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
  return { filename, script, template: descriptor.template.content }
}

test('PDF 导出前弹出积分确认提醒：取消不下载，确认后才签发下载短链；不包含在线预览', async () => {
  const actions = compileSfc('components/ReportExportActions.vue', 'export-actions')
  assert.doesNotMatch(actions.template, /在线预览|emit\('preview'\)/)
  assert.match(actions.template, /pdfDownloadCost/)

  const { filename, script } = compileSfc('pages/report/detail.vue', 'report-pdf-confirm')
  const modals = []
  let tokenCalls = 0
  let modalDecision = false
  const deps = {
    'vue': { ...vue, onUnmounted: () => {} },
    '@dcloudio/uni-app': Object.fromEntries(['onLoad', 'onShow', 'onHide', 'onUnload', 'onShareAppMessage'].map(k => [k, () => {}])),
    '@/stores/user': { useUserStore: () => ({ token: 'tok', userInfo: { id: 1 }, ensureLogin: async () => true }) },
    '@/utils/h5Auth': { requireH5Login: () => true },
    '@/utils/share': { useShareContent: () => () => ({}) },
    '@/utils/format': { formatDateTime: s => s, formatDate: s => s },
    '@/utils/reportNotes': { displayViolationNote: s => s },
    '@/utils/errors': { messageOf: () => '失败' },
    '@/utils/zip': { createZip: () => new Uint8Array() },
    '@/api/request': { ApiError: class ApiError extends Error {}, isTokenExpiredCode: () => false },
    '@/api/points': {
      fetchPoints: async () => ({
        balance: 20,
        checkedInToday: false,
        checkinReward: 5,
        qcCostPerMinute: 0,
        qcMinCharge: 0,
        ocrCostPerImage: 2,
        pdfDownloadCost: 5,
        expiringSoonPoints: 0,
        nextExpiryAt: null,
      }),
    },
    '@/api/qc': {
      confirmSpeakerMapping: async () => ({ id: 12 }),
      createReportToken: async (_id, purpose) => {
        tokenCalls++
        assert.equal(purpose, 'download')
        return { fileName: 'report.pdf', viewUrl: '/v', downloadUrl: '/d?download=1' }
      },
    },
    '@/api/record': {
      absoluteReportUrl: p => `https://example.test${p}`,
      fetchAssets: async () => [],
      fetchExportPdfBytes: async () => new Uint8Array(),
      fetchOriginalBytes: async () => new Uint8Array(),
      fetchReport: async () => ({}),
      fetchTaskStatus: async () => ({ status: 'COMPLETED' }),
      validateDownloadedPdf: async () => {},
    },
  }
  const load = (name) => {
    if (deps[name]) {
      return deps[name]
    }
    if (['@/utils/taskStatus', '@/utils/polling', '@/utils/reportPresentation'].includes(name)) {
      const f = path.join(SRC, `${name.slice(2)}.ts`)
      const ex = {}
      vm.runInNewContext(transpile(fs.readFileSync(f, 'utf8'), f), { exports: ex, require: load }, { filename: f })
      return ex
    }
    return {}
  }
  const exports = {}
  vm.runInNewContext(transpile(script.content, filename), {
    exports,
    require: load,
    uni: {
      showToast() {},
      showLoading() {},
      hideLoading() {},
      showModal: (opts) => {
        modals.push(opts)
        opts.success?.({ confirm: modalDecision })
      },
      downloadFile: opts => opts.success?.({ tempFilePath: '/tmp/a.pdf', statusCode: 200 }),
      openDocument() {},
      navigateTo() {},
      switchTab() {},
    },
  }, { filename })

  const state = exports.default.setup({}, { expose() {} })
  state.report.value = { id: 12, reportNo: 'DT-1', reportVersionId: 1, status: 'PUBLISHED', latestStatus: 'PUBLISHED', taskStatus: 'COMPLETED' }

  // 取消确认：不发 report-token 请求
  modalDecision = false
  await state.exportReport(false)
  assert.equal(modals.length, 1)
  assert.match(modals[0].content, /5 积分/)
  assert.match(modals[0].content, /20 积分/)
  assert.equal(tokenCalls, 0)

  // 点击确认：发起 download 短链
  modalDecision = true
  await state.exportReport(false)
  assert.equal(tokenCalls, 1)
})

function loadAccountForm() {
  const f = path.join(SRC, 'utils/accountForm.ts')
  const ex = {}
  vm.runInNewContext(transpile(fs.readFileSync(f, 'utf8'), f), { exports: ex }, { filename: f })
  return ex
}

test('注册表单支持手机号、邮箱、手动填写邀请码并校验格式', async () => {
  const { filename, script, template } = compileSfc('components/AccountLoginSheet.vue', 'login-sheet')
  assert.match(template, /auth-input-phone/)
  assert.match(template, /auth-input-email/)
  assert.match(template, /auth-input-invite/)
  assert.match(template, /auth-input-password[^>]*password/)
  assert.match(template, /暂不登录，先看看/)

  const registerCalls = []
  const deps = {
    'vue': { ...vue, onMounted: () => {} },
    '@/api/agreement': {
      fetchAgreements: async () => [{ key: 'service-agreement', title: '服务协议', version: '1' }],
      fetchAgreementVersions: async () => ({ 'service-agreement': '1' }),
    },
    '@/api/auth': {
      loginByPassword: async () => ({ token: 't', userInfo: { id: 1 }, isNewUser: false }),
      registerAccount: async (...args) => {
        registerCalls.push(args)
        return { token: 't', userInfo: { id: 1, username: args[0], nickname: args[4] }, isNewUser: true }
      },
    },
    '@/stores/user': { useUserStore: () => ({ setLogin() {} }) },
    '@/utils/accountForm': loadAccountForm(),
    '@/utils/errors': { messageOf: e => e.message },
    '@/utils/referral': { getInviteCode: () => 'SHARE001' },
  }
  const exports = {}
  vm.runInNewContext(transpile(script.content, filename), {
    exports,
    require: name => deps[name] ?? {},
    document: { querySelector: () => null },
    uni: { navigateTo() {} },
  }, { filename })

  const state = exports.default.setup({ visible: true }, { expose() {}, emit() {} })
  state.toggleMode()
  assert.equal(state.inviteCode.value, 'SHARE001')
  state.username.value = 'alice_01'
  state.password.value = '123456'
  state.nickname.value = '爱丽丝'
  state.agreed.value = true

  // 手机号格式非法时拦截
  state.phone.value = '13800'
  await state.submit()
  assert.match(state.errorText.value, /11 位/)
  assert.equal(registerCalls.length, 0)

  // 填写合法手机号、邮箱与手动邀请码后正常提交
  state.phone.value = '13800138000'
  state.email.value = 'alice@example.com'
  state.inviteCode.value = 'MANUAL99'
  await state.submit()
  assert.equal(registerCalls.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(registerCalls[0][5])), {
    phone: '13800138000',
    email: 'alice@example.com',
    inviteCode: 'MANUAL99',
  })
})

test('积分明细弹层支持筛选与分页加载，类型枚举映射为中文', async () => {
  const { filename, script } = compileSfc('components/PointsTransactionsSheet.vue', 'points-tx')
  const calls = []
  const deps = {
    'vue': vue,
    '@/api/points': {
      fetchPointTransactions: async (_token, page, size, direction) => {
        calls.push({ page, size, direction })
        return {
          items: [{ id: page + 1, type: 'PDF_DOWNLOAD', points: -5, relatedJobId: 8, remark: '下载质检报告', createdAt: '2026-12-14T18:30:00+08:00', expiresAt: null }],
          total: 2,
          page,
          size,
        }
      },
    },
    '@/utils/format': { formatDateTime: s => s, formatDate: s => s },
    '@/utils/errors': { messageOf: e => e.message },
  }
  const exports = {}
  vm.runInNewContext(transpile(script.content, filename), {
    exports,
    require: name => deps[name] ?? {},
  }, { filename })

  const state = exports.default.setup({ visible: true, token: 'tok' }, { expose() {}, emit() {} })
  await state.load(true)
  assert.equal(state.items.value.length, 1)
  assert.equal(state.hasMore.value, true)
  assert.equal(state.typeLabel('PDF_DOWNLOAD'), 'PDF 报告下载')
  assert.equal(state.typeLabel('QC_REFUND'), '质检失败退回')

  await state.load(false)
  assert.equal(state.items.value.length, 2)
  assert.equal(state.hasMore.value, false)

  state.switchTab('consume')
  assert.equal(calls.at(-1).direction, 'consume')
  assert.equal(calls.at(-1).page, 0)
})

test('账号设置弹层支持修改资料与修改密码并做本地校验', async () => {
  const { filename, script, template } = compileSfc('components/AccountSettingsSheet.vue', 'account-settings')
  assert.equal((template.match(/type="password"[^>]*password/g) || []).length, 3)
  const emitted = []
  const profilePayloads = []
  const passwordPayloads = []
  const deps = {
    'vue': vue,
    '@/utils/accountForm': loadAccountForm(),
    '@/utils/platform': { IS_H5: true },
    '@/api/auth': {
      updateProfile: async (_token, payload) => {
        profilePayloads.push(payload)
        return { id: 1, username: 'zhangsan', ...payload, hasPassword: true, hasWechat: false }
      },
      changePassword: async (_token, oldPwd, newPwd) => {
        passwordPayloads.push({ oldPwd, newPwd })
        return null
      },
    },
    '@/utils/errors': { messageOf: e => e.message },
  }
  const exports = {}
  vm.runInNewContext(transpile(script.content, filename), {
    exports,
    require: name => deps[name] ?? {},
  }, { filename })

  const profileState = exports.default.setup(
    { visible: true, mode: 'profile', token: 'tok', userInfo: { id: 1, username: 'zhangsan', nickname: '张三' } },
    { expose() {}, emit: (name, ...args) => emitted.push([name, ...args]) },
  )
  profileState.nickname.value = '张三丰'
  profileState.phone.value = '13900139000'
  profileState.email.value = 'zsf@example.com'
  await profileState.submitProfile()
  assert.deepEqual(JSON.parse(JSON.stringify(profilePayloads[0])), { nickname: '张三丰', phone: '13900139000', email: 'zsf@example.com' })
  assert.equal(emitted[0][0], 'profileUpdated')

  const pwdState = exports.default.setup(
    { visible: true, mode: 'password', token: 'tok', userInfo: null },
    { expose() {}, emit: (name, ...args) => emitted.push([name, ...args]) },
  )
  pwdState.oldPassword.value = '123456'
  pwdState.newPassword.value = '654321'
  pwdState.confirmPassword.value = '000000'
  await pwdState.submitPassword()
  assert.match(pwdState.errorText.value, /不一致/)
  assert.equal(passwordPayloads.length, 0)

  pwdState.confirmPassword.value = '654321'
  await pwdState.submitPassword()
  assert.deepEqual(JSON.parse(JSON.stringify(passwordPayloads[0])), { oldPwd: '123456', newPwd: '654321' })
  assert.equal(emitted.at(-1)[0], 'passwordChanged')
})

test('小程序端修改资料时手机号不可编辑，提交资料不携带手机号', async () => {
  const { filename, script, template } = compileSfc('components/AccountSettingsSheet.vue', 'account-settings-mp')
  assert.match(template, /:disabled="!phoneEditable"/)
  const profilePayloads = []
  const deps = {
    'vue': vue,
    '@/utils/accountForm': loadAccountForm(),
    '@/utils/platform': { IS_H5: false },
    '@/api/auth': {
      updateProfile: async (_token, payload) => {
        profilePayloads.push(payload)
        return { id: 1, username: 'zhangsan', ...payload, hasPassword: true, hasWechat: true }
      },
      changePassword: async () => null,
    },
    '@/utils/errors': { messageOf: e => e.message },
  }
  const exports = {}
  vm.runInNewContext(transpile(script.content, filename), {
    exports,
    require: name => deps[name] ?? {},
  }, { filename })
  const state = exports.default.setup(
    { visible: true, mode: 'profile', token: 'tok', userInfo: { id: 1, username: 'zhangsan', nickname: '张三', phone: '13900139000' } },
    { expose() {}, emit() {} },
  )
  assert.equal(state.phoneEditable, false)
  state.nickname.value = '张三丰'
  state.phone.value = '13800138000'
  await state.submitProfile()
  assert.deepEqual(JSON.parse(JSON.stringify(profilePayloads[0])), { nickname: '张三丰', email: '' })
})

test('安心页集成账号设置、积分明细与到期日、完整邀请信息且置顶展示（无退出登录入口）', () => {
  const { template } = compileSfc('pages/about/index.vue', 'about-full')
  assert.match(template, /修改个人资料/)
  assert.match(template, /修改密码/)
  assert.doesNotMatch(template, /退出登录/)
  assert.match(template, /登录 \/ 注册账号/)
  assert.match(template, /查看积分明细/)
  assert.match(template, /nextExpiryAt/)
  assert.match(template, /复制邀请链接/)
  assert.match(template, /todayRewardCount/)
  assert.match(template, /受邀好友列表/)
  assert.match(template, /<PointsTransactionsSheet/)
  assert.match(template, /<AccountSettingsSheet/)
  // 积分、账号、邀请卡片排在「我们的边界 / 我们不做的事」之前
  assert.ok(template.indexOf('profile-card') < template.indexOf('我们不做的事'))
  assert.ok(template.indexOf('points-card') < template.indexOf('我们不做的事'))
  assert.ok(template.indexOf('invite-card') < template.indexOf('我们不做的事'))
})

test('底部弹层锁定宿主页面滚动并限制内部 scroll-view 高度不溢出', () => {
  const sheets = [
    'components/PointsTransactionsSheet.vue',
    'components/AccountSettingsSheet.vue',
    'components/ConsentSheet.vue',
    'components/SurveySheet.vue',
  ]
  for (const rel of sheets) {
    const raw = fs.readFileSync(path.join(SRC, rel), 'utf8')
    const compiled = compileSfc(rel, `sheet-scroll-${rel}`)
    assert.match(compiled.template, /class="backdrop"[\s\S]*@touchmove\.stop\.prevent/, `${rel} should lock backdrop touchmove`)
    assert.match(compiled.template, /<scroll-view[^>]*scroll-y/, `${rel} should use bounded scroll-view`)
    assert.match(raw, /overflow:\s*hidden;/, `${rel} should clip outer .sheet overflow`)
    assert.match(raw, /max-height:\s*8[0-4]vh;/, `${rel} should constrain sheet max-height`)
    assert.doesNotMatch(raw, /(?:^|[\s{;])height:\s*50vh;/, `${rel} should not hardcode fixed body height`)
  }

  const loginRaw = fs.readFileSync(path.join(SRC, 'components/AccountLoginSheet.vue'), 'utf8')
  const loginCompiled = compileSfc('components/AccountLoginSheet.vue', 'login-scroll')
  assert.match(loginCompiled.template, /class="auth-backdrop"[\s\S]*@touchmove\.stop\.prevent/)
  assert.match(loginCompiled.template, /<scroll-view[^>]*:scroll-y="!standalone"/)
  assert.match(loginRaw, /overflow:\s*hidden;/)

  for (const host of ['pages/about/index.vue', 'pages/upload/index.vue']) {
    const compiled = compileSfc(host, `host-scroll-${host}`)
    assert.match(compiled.template, /<page-meta\s+:page-style="sheetOpen \? 'overflow: hidden;' : ''"/, `${host} should bind page-meta overflow lock`)
  }
})
