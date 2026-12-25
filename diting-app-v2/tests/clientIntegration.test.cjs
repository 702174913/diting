const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { parse, compileScript, compileTemplate } = require('@vue/compiler-sfc')

const plain = value => JSON.parse(JSON.stringify(value))

/** 只装载本次对接的 API 及其直接依赖；uni 网络由确定性桩代替。 */
function client(options = {}) {
  let token = 'test-token'
  let unauthorized = 0
  let uploadResponse = { code: 0, message: 'ok', data: { id: 1, kind: 'AUDIO' } }
  let requestResponse = { code: 0, message: 'ok', data: null }
  const calls = []
  const uploads = []
  const storage = options.storage ?? {}
  const modules = new Map()
  const uni = {
    getStorageSync: key => storage[key] ?? '',
    setStorageSync: (key, value) => {
      storage[key] = value
    },
    removeStorageSync: (key) => {
      delete storage[key]
    },
    request(request) {
      calls.push(request)
      Promise.resolve()
        .then(() => (options.respond?.(request) ?? requestResponse))
        .then(data => request.success({ statusCode: options.httpStatus ?? 200, data }))
        .catch(error => request.fail({ errMsg: error.message }))
    },
    getFileSystemManager: () => ({}),
    uploadFile(request) {
      uploads.push(request)
      request.success({ statusCode: 200, data: JSON.stringify(uploadResponse) })
      return { onProgressUpdate() {} }
    },
  }
  if (options.nativeUpload === false)
    delete uni.getFileSystemManager
  if (options.readFile)
    uni.getFileSystemManager = () => ({ readFile: options.readFile })
  function load(name, parent = '') {
    if (name === '@/utils/authToken') {
      return { getToken: () => token, clearToken: () => { token = '' } }
    }
    const file = name.startsWith('@/') && !name.endsWith('.vue')
      ? path.resolve(__dirname, '../src', `${name.slice(2)}.ts`)
      : name.startsWith('@/') && name.endsWith('.vue')
        ? path.resolve(__dirname, '../src', name.slice(2))
        : path.resolve(path.dirname(parent), `${name}.ts`)
    if (modules.has(file))
      return modules.get(file)
    const exports = {}
    modules.set(file, exports)
    const source = fs.readFileSync(file, 'utf8').replace('import.meta.env.VITE_BASE_URL', "''")
    const code = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
    } }).outputText
    vm.runInNewContext(code, {
      exports, require: name2 => load(name2, file), uni, ...options.globals,
    }, { filename: file })
    return exports
  }
  const request = load('@/api/request')
  request.onUnauthorized(() => { unauthorized++ })
  return {
    load, calls, uploads, request, storage,
    setToken: value => { token = value },
    setUpload: data => { uploadResponse = data },
    setRespond: data => { requestResponse = data },
    get token() { return token },
    get unauthorized() { return unauthorized },
  }
}

/* ---------- 请求层 ---------- */

test('登录为 JSON 请求且不带 Bearer，其他请求用 Authorization 头并禁用跨域 cookie', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: { token: 'jwt', tokenType: 'Bearer', expiresIn: 7200, user: { id: 2, username: 'zhangsan', nickname: '张三', pointsBalance: 5, inviteCode: 'VXDDKK25' } } }) })
  const result = await c.load('@/api/auth').loginByPassword('zhangsan', '123456')
  assert.equal(c.calls[0].url, 'http://127.0.0.1:8080/api/client/auth/login')
  assert.equal(c.calls[0].method, 'POST')
  assert.deepEqual(plain(c.calls[0].data), { username: 'zhangsan', password: '123456' })
  assert.equal(c.calls[0].header.Authorization, undefined)
  assert.equal(result.token, 'jwt')
  assert.equal(result.userInfo.pointsBalance, 5)
  assert.equal(result.userInfo.inviteCode, 'VXDDKK25')

  await c.request.request({ url: '/api/client/user/me' })
  assert.equal(c.calls[1].url, 'http://127.0.0.1:8080/api/client/user/me')
  assert.equal(c.calls[1].header.Authorization, 'Bearer test-token')
  assert.equal(c.calls[1].withCredentials, false)
})

test('微信登录走 /api/client/auth/wechat-login：公共接口、只带 code 与选填 inviteCode', async () => {
  const c = client({
    respond: () => ({
      code: 0,
      message: 'ok',
      data: {
        token: 'wx-jwt',
        tokenType: 'Bearer',
        expiresIn: 7200,
        user: { id: 7, username: 'wx_abc123', nickname: '微信用户', pointsBalance: 10, inviteCode: 'DW3PTC4V' },
      },
    }),
  })
  const auth = c.load('@/api/auth')
  const result = await auth.loginByWechat('081xYz000abcde1', ' DW3PTC4V ')
  assert.equal(c.calls[0].url, 'http://127.0.0.1:8080/api/client/auth/wechat-login')
  assert.equal(c.calls[0].method, 'POST')
  assert.deepEqual(plain(c.calls[0].data), { code: '081xYz000abcde1', inviteCode: 'DW3PTC4V' })
  assert.equal(c.calls[0].header.Authorization, undefined)
  assert.equal(result.token, 'wx-jwt')
  assert.equal(result.userInfo.username, 'wx_abc123')
  assert.equal(result.userInfo.inviteCode, 'DW3PTC4V')

  // 不传邀请码时请求体只保留 code
  await auth.loginByWechat('code2')
  assert.deepEqual(plain(c.calls[1].data), { code: 'code2' })
})

test('微信登录邀请码无效返回 400 原文提示且不清本地归因', async () => {
  const c = client({
    storage: { diting_invite_code: 'BADCODE1' },
    respond: () => ({ code: 400, message: '邀请码无效', data: null }),
    httpStatus: 400,
  })
  await assert.rejects(
    c.load('@/api/auth').loginByWechat('code', 'BADCODE1'),
    error => error.code === 400 && error.message === '邀请码无效',
  )
  assert.equal(c.storage.diting_invite_code, 'BADCODE1')
})

test('注册带邀请码并在成功后清除归因', async () => {
  const c = client({
    storage: { diting_invite_code: 'DW3PTC4V' },
    respond: request => request.url.includes('/register')
      ? { code: 0, message: 'ok', data: { id: 9, username: 'user001', nickname: '新用户', pointsBalance: 10, inviteCode: 'AB12CD34' } }
      : { code: 0, message: 'ok', data: { token: 'jwt', tokenType: 'Bearer', expiresIn: 7200, user: { id: 9, username: 'user001', nickname: '新用户', pointsBalance: 10, inviteCode: 'AB12CD34' } } },
  })
  const result = await c.load('@/api/auth').registerAccount('user001', '123456', true, {})
  const register = c.calls[0]
  assert.equal(register.url, 'http://127.0.0.1:8080/api/client/auth/register')
  assert.equal(register.method, 'POST')
  // nickname 未填不占位；JSON 序列化后不带该字段
  assert.deepEqual(plain(register.data), { username: 'user001', password: '123456', inviteCode: 'DW3PTC4V' })
  assert.equal(c.calls[1].url, 'http://127.0.0.1:8080/api/client/auth/login')
  assert.equal(result.isNewUser, true)
  assert.equal(c.storage.diting_invite_code, undefined)
})

test('HTTP 401 清理登录态；旧身份的迟到 401 不清新身份', async () => {
  const c = client({ respond: () => ({ code: 401, message: '未登录或 token 过期', data: null }), httpStatus: 401 })
  await assert.rejects(c.request.request({ url: '/api/client/user/me' }), error => error.code === 401)
  assert.equal(c.unauthorized, 1)
  assert.equal(c.token, '')

  c.setToken('new-token')
  await assert.rejects(c.request.request({ url: '/api/client/user/me', token: 'old-token' }))
  assert.equal(c.token, 'new-token')
  await assert.rejects(c.request.request({ url: '/api/client/user/me' }))
  assert.equal(c.token, '')
  assert.equal(c.unauthorized, 2)
})

test('积分不足的 400 与重复签到的 409 都给出原始 message', async () => {
  const c = client({ respond: () => ({ code: 400, message: '积分不足，本次下载需要 5 积分，当前可用 2 积分', data: null }), httpStatus: 400 })
  await assert.rejects(c.request.request({ url: '/api/client/qc/analyze', method: 'POST', data: {} }), error => error.code === 400 && /积分不足/.test(error.message))
  const c2 = client({ respond: () => ({ code: 409, message: '今日已签到', data: null }), httpStatus: 409 })
  await assert.rejects(c2.request.request({ url: '/api/client/points/checkin', method: 'POST' }), error => error.symbol === 'CONFLICT')
})

/* ---------- 质检记录 ---------- */

function summary(overrides = {}) {
  return {
    id: 12, status: 'COMPLETED', stage: '已完成', speakerCount: 2,
    violationCount: 3, errorMessage: null,
    createdAt: '2026-12-06T06:38:20.992655Z', updatedAt: '2026-12-10T10:49:00.82407Z',
    ...overrides,
  }
}

function detail(overrides = {}) {
  return {
    id: 12,
    status: 'COMPLETED',
    stage: '已完成',
    speaker: 'agent',
    transcript: '全文',
    ocrText: '',
    speakers: [
      { speakerId: '1', sampleText: '我是客服', summary: '', segmentCount: 2 },
      { speakerId: '2', sampleText: '我是客户', summary: '', segmentCount: 2 },
    ],
    transcriptSegments: [
      { speakerId: '1', text: '您好，我是XX委托的' },
      { speakerId: '2', text: '知道了' },
    ],
    needsSpeakerMapping: false,
    speakerMapping: { '1': 'agent', '2': 'customer' },
    qcResult: {
      violations: [{
        code: 'A05', name: '未表明机构', count: 1, layer: 'anchor',
        evidence: '您好', evidenceList: ['您好'], score: 0.95, primary: true,
        segments: [0], status: 'violation', source: null, confidence: 0.9,
      }],
      allHits: [], counts: { A05: 1 }, segments: 2,
    },
    popupAnswers: { P1: 'A' },
    popupResult: { answers: { P1: 'A' }, decisions: [], violationCount: 1, escalateCount: 0 },
    errorMessage: null,
    createdAt: '2026-12-06T06:38:20.992655Z',
    updatedAt: '2026-12-06T06:41:00.000000Z',
    ...overrides,
  }
}

test('列表页码转换为从 0 起，size 上限 50；摘要映射到卡片结构', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: { items: [summary(), summary({ id: 5, status: 'WAITING_SPEAKER', violationCount: 0 }), summary({ id: 6, status: 'PENDING' }), summary({ id: 7, status: 'FAILED' })], total: 41, page: 1, size: 20 } }) })
  const result = await c.load('@/api/record').fetchTaskList(c.token, 2)
  assert.equal(c.calls.length, 1)
  assert.equal(c.calls[0].url, 'http://127.0.0.1:8080/api/client/qc/analyze?page=1&size=20')
  assert.equal(c.calls[0].header.Authorization, 'Bearer test-token')
  assert.equal(result.pageSize, 20)
  assert.equal(result.total, 41)
  assert.equal(result.items[0].status, 'COMPLETED')
  assert.equal(result.items[0].violationCount, 3)
  assert.equal(result.items[0].reportPublished, true)
  assert.equal(result.items[1].status, 'WAITING_SPEAKER')
  assert.equal(result.items[1].reportPublished, false)
  assert.equal(result.items[2].status, 'QUEUED')
  assert.equal(result.items[3].status, 'FAILED')
})

test('详情每次用 /{id} 直接查询；并发拉报告/状态/原件只触发一次详情请求', async () => {
  const c = client({ respond: request => request.url.endsWith('/media')
    ? { code: 0, message: 'ok', data: [{ id: 2, kind: 'AUDIO', originalName: '通话.m4a', url: 'https://oss/x.m4a', contentType: 'audio/m4a', size: 9 }] }
    : { code: 0, message: 'ok', data: detail() } })
  const api = c.load('@/api/record')
  await Promise.all([
    api.fetchReport(12, c.token),
    api.fetchTaskStatus(12, c.token),
    api.fetchAssets(12, c.token),
  ])
  assert.equal(c.calls.filter(call => call.url.endsWith('/12')).length, 1)
  await api.fetchTaskStatus(12, c.token)
  assert.equal(c.calls.filter(call => call.url.endsWith('/12')).length, 2)
})

test('详情映射：转写分段成句子，违规证据在原文里点亮，角色来自 speakerMapping', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: detail() }) })
  const report = await c.load('@/api/record').fetchReport(12, c.token)
  assert.equal(report.status, 'PUBLISHED')
  assert.equal(report.sentenceCount, 2)
  assert.equal(report.flaggedCount, 1)
  assert.equal(report.violationCount, 1)
  assert.equal(report.riskScore, null)
  assert.equal(report.sentences[0].text, '您好，我是XX委托的')
  assert.equal(report.sentences[0].speakerId, 1)
  assert.equal(report.sentences[0].role, 'AGENT')
  assert.equal(report.sentences[1].role, 'CUSTOMER')
  assert.deepEqual(plain(report.sentences[0].highlights), [{ sentenceId: 1, start: 0, end: 2 }])
  assert.equal(report.sentences[1].highlights.length, 0)
  assert.equal(report.matches[0].rules[0].serialNumber, 'A05')
  assert.equal(report.matches[0].rules[0].violationName, '未表明机构')
  assert.equal(report.matches[0].content, '您好，我是XX委托的')
  assert.deepEqual(plain(report.matches[0].quotes), [{ speaker: '1', text: '您好，我是XX委托的' }])
  assert.equal(report.rolesConfirmed, true)
  assert.deepEqual(plain(report.speakerMapping), [{ speakerId: 1, role: 'AGENT' }, { speakerId: 2, role: 'CUSTOMER' }])
})

test('问题 tab：多段命中和缺 segments 时均展示完整对话句并保留命中高亮', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: detail({
    transcriptSegments: [
      { speakerId: '2', text: '我们这边帮您办好分期了。' },
      { speakerId: '1', text: '不确认就给我办了吗？' },
      { speakerId: '2', text: '不尊重的话我们就直接上门去催收。' },
    ],
    qcResult: {
      violations: [
        {
          code: 'A45', name: '未经同意办理分期', count: 2, layer: 'regex',
          evidence: '办好分期', evidenceList: ['办好分期', '不确认就给我办'], score: 0.9, primary: true,
          segments: [1, 0], status: 'violation', source: null, confidence: 0.9,
        },
        {
          code: 'A63', name: '外访前未提前告知', count: 1, layer: 'anchor',
          evidence: '直接上门', evidenceList: ['直接上门'], score: 0.95, primary: true,
          segments: null, status: 'violation', source: null, confidence: 0.95,
        },
      ],
      allHits: [], counts: { A45: 2, A63: 1 }, segments: 3,
    },
  }) }) })
  const report = await c.load('@/api/record').fetchReport(12, c.token)
  assert.equal(report.matches.length, 2)
  assert.deepEqual(plain(report.matches[0].quotes), [
    { speaker: '2', text: '我们这边帮您办好分期了。' },
    { speaker: '1', text: '不确认就给我办了吗？' },
  ])
  assert.deepEqual(plain(report.matches[1].quotes), [
    { speaker: '2', text: '不尊重的话我们就直接上门去催收。' },
  ])
  assert.equal(report.matches[1].content, '不尊重的话我们就直接上门去催收。')
})

test('等待确认说话人：needsSpeakerMapping 透传，未完成质检不发布', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: detail({
    status: 'WAITING_SPEAKER', needsSpeakerMapping: true, speakerMapping: {}, qcResult: null, popupResult: null,
  }) }) })
  const report = await c.load('@/api/record').fetchReport(12, c.token)
  assert.equal(report.status, 'ANALYZING')
  assert.equal(report.needsSpeakerMapping, true)
  assert.equal(report.rolesConfirmed, false)
  assert.equal(report.speakers.length, 2)
  assert.equal(report.speakers[0].sampleText, '我是客服')
})

test('弹框结论补充冲突/存疑口径，不重复违规列表', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: detail({
    popupResult: {
      answers: { P1: 'A' },
      decisions: [
        { code: 'A05', ruleName: '未表明机构', status: 'violation', statusCn: '违规成立', basis: '弹框答案与录音一致', evidence: ['您好'], sources: ['录音', '弹框'], escalate: false, popupId: 'P1', popupAnswer: 'A' },
        { code: 'A06', ruleName: '态度类', status: 'conflict', statusCn: '相互冲突', basis: '录音与弹框答案冲突', evidence: [], sources: ['弹框'], escalate: true, popupId: 'P2', popupAnswer: 'B' },
      ],
      violationCount: 1,
      escalateCount: 1,
    },
  }) }) })
  const report = await c.load('@/api/record').fetchReport(12, c.token)
  assert.equal(report.matches.length, 2)
  assert.equal(report.matches[1].label, '弹框确认')
  assert.equal(report.matches[1].rules[0].serialNumber, 'A06')
  assert.equal(report.matches[1].content, '录音与弹框答案冲突')
})

test('纯图片任务：OCR 全文作为单句展示，来源为 IMAGE', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: detail({
    transcriptSegments: [], ocrText: '欠款两万元，请尽快还款', speaker: 'customer', qcResult: null,
  }) }) })
  const report = await c.load('@/api/record').fetchReport(12, c.token)
  assert.equal(report.status, 'ANALYZING')
  assert.equal(report.sentenceCount, 1)
  assert.equal(report.sentences[0].sourceKind, 'IMAGE')
  assert.equal(report.sentences[0].text, '欠款两万元，请尽快还款')
  assert.equal(report.sentences[0].role, 'CUSTOMER')
})

test('media 接口映射为原件资产，含 OSS 短链', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: [
    { id: 2, kind: 'AUDIO', originalName: '通话.m4a', url: 'https://oss/x.m4a?sig=1', contentType: 'audio/x-m4a', size: 2934308 },
    { id: 3, kind: 'IMAGE', originalName: '截图.png', url: 'https://oss/y.png?sig=1', contentType: 'image/png', size: 1200 },
  ] }) })
  const assets = await c.load('@/api/record').fetchAssets(12, c.token)
  assert.equal(assets.length, 2)
  assert.equal(assets[0].kind, 'AUDIO')
  assert.equal(assets[0].filename, '通话.m4a')
  assert.equal(assets[0].url, 'https://oss/x.m4a?sig=1')
  assert.equal(assets[0].sizeBytes, 2934308)
  assert.equal(assets[1].sequence, 2)
})

/* ---------- 上传与提交 ---------- */

test('录音走 /upload/audio 的 multipart file 字段并带 Bearer 头', async () => {
  const c = client()
  c.setUpload({ code: 0, message: 'ok', data: { id: 7, kind: 'AUDIO', durationSeconds: 125, objectKey: 'client/audio/x.mp3', url: 'https://oss/x.mp3', size: 100, contentType: 'audio/mpeg', originalName: '原录音.mp3' } })
  const response = await c.load('@/api/upload').uploadAudio({ path: 'memory/原录音.mp3', name: '原录音.mp3' }, c.token)
  assert.equal(c.uploads.length, 1)
  assert.equal(c.uploads[0].name, 'file')
  assert.equal(c.uploads[0].filePath, 'memory/原录音.mp3')
  assert.equal(c.uploads[0].url, 'http://127.0.0.1:8080/api/client/upload/audio')
  assert.equal(c.uploads[0].header.Authorization, 'Bearer test-token')
  assert.equal(response.id, 7)
  assert.equal(response.durationSeconds, 125)
})

test('图片批量一次请求，多个 files 字段、按输入顺序返回 ID', async () => {
  const c = client({ readFile: options => options.success({ data: new Uint8Array([1, 2, 3]).buffer }) })
  c.setRespond({ code: 0, message: 'ok', data: [{ id: 21, kind: 'IMAGE' }, { id: 22, kind: 'IMAGE' }] })
  const responses = await c.load('@/api/upload').uploadImages([
    { path: 'tmp/1.png', name: '1.png', size: 3 },
    { path: 'tmp/2.jpg', name: '2.jpg', size: 3 },
  ], c.token)
  assert.equal(c.calls.length, 1)
  const call = c.calls[0]
  assert.equal(call.url, 'http://127.0.0.1:8080/api/client/upload/images')
  assert.equal(call.method, 'POST')
  assert.match(call.header['Content-Type'], /^multipart\/form-data; boundary=diting/)
  assert.equal(call.header.Authorization, 'Bearer test-token')
  // data 在 vm 沙箱里创建，跨 realm 的 instanceof 不可靠，用内部类型标记断言
  assert.equal(Object.prototype.toString.call(call.data), '[object ArrayBuffer]')
  const body = Buffer.from(call.data).toString('latin1')
  assert.equal(body.match(/name="files"/g).length, 2)
  assert.match(body, /filename="1\.png"/)
  assert.match(body, /Content-Type: image\/png/)
  assert.match(body, /filename="2\.jpg"/)
  assert.match(body, /Content-Type: image\/jpeg/)
  assert.deepEqual(responses.map(item => item.id), [21, 22])
})

test('图片批量校验：超过 10 张、不支持格式与超大文件都被本地拦截，不发请求', async () => {
  const c = client({ readFile: options => options.success({ data: new Uint8Array(1).buffer }) })
  const api = c.load('@/api/upload')
  const ten = Array.from({ length: 10 }, (_, i) => ({ path: `tmp/${i}.png`, name: `${i}.png`, size: 10 }))
  const eleven = [...ten, { path: 'tmp/x.png', name: 'x.png', size: 10 }]
  await assert.rejects(api.uploadImages(eleven, c.token))
  await assert.rejects(api.uploadImages([{ path: 'tmp/a.heic', name: 'a.heic', size: 10 }], c.token))
  await assert.rejects(api.uploadImages([{ path: 'tmp/a.png', name: 'a.png', size: 0 }], c.token))
  await assert.rejects(api.uploadImages([{ path: 'tmp/a.png', name: 'a.png', size: 10 * 1024 * 1024 + 1 }], c.token))
  assert.equal(c.calls.length, 0)
  // 校验通过的 10 张走一次批量请求（微信端手工 multipart）
  await api.uploadImages(ten, c.token)
  assert.equal(c.calls.length, 1)
})

test('录音本地预检：新后端格式放行 WAV/M4A，大小上限 200MB', async () => {
  const c = client()
  const api = c.load('@/api/upload')
  api.validateAudioFile({ name: 'a.wav', size: 1024 })
  api.validateAudioFile({ name: 'b.m4a', size: 1024 })
  await assert.rejects(Promise.resolve().then(() => api.validateAudioFile({ name: 'a.txt', size: 1024 })))
  await assert.rejects(Promise.resolve().then(() => api.validateAudioFile({ name: 'a.mp3', size: 0 })))
  await assert.rejects(Promise.resolve().then(() => api.validateAudioFile({ name: 'a.mp3', size: 200 * 1024 * 1024 + 1 })))
  assert.equal(c.calls.length, 0)
})

test('提交质检：audioUploadId / imageUploadIds / popupAnswers 各归各位；纯图片才带 speaker', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: detail({ id: 33 }) }) })
  const api = c.load('@/api/qc')
  const task = await api.submitAnalyze({
    audioUploadId: 7,
    imageUploadIds: [21, 22],
    popupAnswers: { P1: 'B', P2: 'A' },
  }, c.token)
  const call = c.calls[0]
  assert.equal(call.url, 'http://127.0.0.1:8080/api/client/qc/analyze')
  assert.equal(call.method, 'POST')
  assert.deepEqual(plain(call.data), { audioUploadId: 7, imageUploadIds: [21, 22], popupAnswers: { P1: 'B', P2: 'A' } })
  assert.equal(task.id, 33)

  const imageOnly = client({ respond: () => ({ code: 0, message: 'ok', data: null }) })
  await imageOnly.load('@/api/qc').submitAnalyze({ imageUploadIds: [1], speaker: 'customer' }, imageOnly.token)
  assert.deepEqual(plain(imageOnly.calls[0].data), { imageUploadIds: [1], speaker: 'customer' })
})

test('确认说话人：PUT speaker-mapping 提交每个说话人的角色', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: detail() }) })
  await c.load('@/api/qc').confirmSpeakerMapping(12, { '1': 'agent', '2': 'customer' }, c.token)
  const call = c.calls[0]
  assert.equal(call.url, 'http://127.0.0.1:8080/api/client/qc/analyze/12/speaker-mapping')
  assert.equal(call.method, 'PUT')
  assert.deepEqual(plain(call.data), { speakerMapping: { '1': 'agent', '2': 'customer' } })
})

test('弹框题目来自 popup-questions 接口，答案原样带回', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: [
    { id: 'P1', seq: 1, question: '客户是否明确表示拒绝还款？', options: [{ key: 'A', label: '是', value: 'yes' }, { key: 'B', label: '否', value: 'no' }], relatedCodes: ['A01'] },
  ] }) })
  const survey = c.load('@/utils/survey')
  const questions = await c.load('@/api/question').fetchSurveyQuestions(c.token)
  assert.equal(c.calls[0].url, 'http://127.0.0.1:8080/api/client/qc/analyze/popup-questions')
  assert.equal(questions[0].id, 'P1')
  assert.deepEqual(plain(survey.toPopupAnswers({ P1: 'B' }, questions)), { P1: 'B' })
  assert.deepEqual(plain(survey.buildSurveyQuestions([])), [])
})

/* ---------- PDF 报告短链 ---------- */

test('report-token：purpose 走查询串，downloadUrl 拼上基址成完整地址', async () => {
  const makeResponse = (body, { status = 200, contentType = 'application/json' } = {}) => {
    const raw = typeof body === 'string' ? body : JSON.stringify(body)
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: {
        get: name => (String(name).toLowerCase() === 'content-type' ? contentType : null),
      },
      json: async () => JSON.parse(raw),
      text: async () => raw,
      arrayBuffer: async () => {
        const buf = Buffer.from(raw)
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
      },
    }
  }
  const requested = []
  const c = client({ globals: {
    document: {},
    fetch: async (url, init) => {
      requested.push({ url, init })
      // report-token 是 JSON 接口；随后按短链地址拉取 PDF 字节流
      if (String(url).includes('/report-token')) {
        return makeResponse({
          code: 0,
          message: 'ok',
          data: { fileName: '【递听】DT-20261206-000002.pdf', viewUrl: '/api/client/qc/report/T/v.pdf', downloadUrl: '/api/client/qc/report/T/d.pdf?download=1' },
        })
      }
      return makeResponse('%PDF-1.4 test', { contentType: 'application/pdf' })
    },
  } })
  const api = c.load('@/api/record')
  const view = await c.load('@/api/qc').createReportToken(2, 'view', c.token)
  assert.equal(requested[0].url, 'http://127.0.0.1:8080/api/client/qc/analyze/2/report-token?purpose=view')
  assert.equal(requested[0].init.method, 'POST')
  assert.equal(requested[0].init.headers.Authorization, 'Bearer test-token')
  assert.equal(api.absoluteReportUrl(view.viewUrl), 'http://127.0.0.1:8080/api/client/qc/report/T/v.pdf')

  const bytes = await api.fetchExportPdfBytes(2, c.token)
  assert.equal(Buffer.from(bytes).toString().slice(0, 5), '%PDF-')
  const download = requested.find(item => String(item.url).includes('/api/client/qc/report/'))
  assert.equal(download.url, 'http://127.0.0.1:8080/api/client/qc/report/T/d.pdf?download=1')
  // 领短链的请求先于按短链下载
  assert.ok(requested.findIndex(item => String(item.url).includes('purpose=download'))
    < requested.findIndex(item => String(item.url).includes('/api/client/qc/report/')))
})

test('小程序 PDF 下载识别 401 信封，不把 JSON 当文档打开', async () => {
  const data = new TextEncoder().encode(JSON.stringify({ code: 401, message: '未登录或 token 过期', data: null })).buffer
  const c = client({ readFile: options => options.success({ data }) })
  await assert.rejects(c.load('@/api/record').validateDownloadedPdf('/tmp/report.pdf', 200, c.token), error => error.code === 401)
  assert.equal(c.token, '')
  assert.equal(c.unauthorized, 1)
})

test('小程序真实 PDF 文件通过签名校验', async () => {
  const data = new TextEncoder().encode('%PDF-1.4 test').buffer
  const c = client({ readFile: options => options.success({ data }) })
  await c.load('@/api/record').validateDownloadedPdf('/tmp/report.pdf', 200, c.token)
})

test('删除单条记录走 DELETE /api/client/qc/analyze/{id}', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: null }) })
  const result = await c.load('@/api/record').deleteRecording(12, c.token)
  assert.equal(c.calls[0].url, 'http://127.0.0.1:8080/api/client/qc/analyze/12')
  assert.equal(c.calls[0].method, 'DELETE')
  assert.equal(c.calls[0].header.Authorization, 'Bearer test-token')
  assert.equal(result.status, 'DELETED')
})

test('微信登录可携带 phoneCode，手机号授权绑定走 /api/client/auth/wechat-phone', async () => {
  const c = client({
    respond: request => request.url.endsWith('/wechat-phone')
      ? { code: 0, message: 'ok', data: { id: 7, username: 'wx_abc', nickname: '微信用户', phone: '13800138000', phoneBound: true, needPhoneAuth: false, pointsBalance: 60, inviteCode: 'INVITE01' } }
      : { code: 0, message: 'ok', data: { token: 'wx-jwt', tokenType: 'Bearer', expiresIn: 7200, user: { id: 7, username: 'wx_abc', nickname: '微信用户', phone: null, phoneBound: false, needPhoneAuth: true, pointsBalance: 10, inviteCode: 'INVITE01' } } },
  })
  const auth = c.load('@/api/auth')
  const login = await auth.loginByWechat('wx-code', 'INVITE01', 'phone-auth-code')
  assert.deepEqual(plain(c.calls[0].data), { code: 'wx-code', inviteCode: 'INVITE01', phoneCode: 'phone-auth-code' })
  assert.equal(login.userInfo.needPhoneAuth, true)
  assert.equal(login.userInfo.phoneBound, false)
  const bound = await auth.bindWechatPhone('phone-auth-code', 'wx-jwt')
  assert.equal(c.calls[1].url, 'http://127.0.0.1:8080/api/client/auth/wechat-phone')
  assert.equal(c.calls[1].method, 'POST')
  assert.deepEqual(plain(c.calls[1].data), { phoneCode: 'phone-auth-code' })
  assert.equal(bound.phoneBound, true)
  assert.equal(bound.needPhoneAuth, false)
})

test('403 PHONE_AUTH_REQUIRED 解析 errorCode 为 PHONE_AUTH_REQUIRED 并触发手机号授权回调', async () => {
  const c = client({ respond: () => ({ code: 403, message: '请先完成手机号授权', data: null, errorCode: 'PHONE_AUTH_REQUIRED' }), httpStatus: 403 })
  const request = c.load('@/api/request')
  let called = 0
  request.onPhoneAuthRequired(() => { called++ })
  await assert.rejects(
    request.request({ url: '/api/client/qc/analyze' }),
    error => error.code === 403 && error.symbol === 'PHONE_AUTH_REQUIRED',
  )
  assert.equal(called, 1)
})

test('积分到期订阅授权上报走 /api/client/points/expiry-subscription', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: null }) })
  const points = c.load('@/api/points')
  await points.reportExpirySubscription(true, c.token)
  assert.equal(c.calls[0].url, 'http://127.0.0.1:8080/api/client/points/expiry-subscription')
  assert.equal(c.calls[0].method, 'POST')
  assert.deepEqual(plain(c.calls[0].data), { subscribed: true })
})

/* ---------- 积分 / 邀请 / 法律条文 ---------- */

test('积分概览、签到、明细走对的接口并原样返回', async () => {
  const c = client({ respond: request => ({
    code: 0, message: 'ok',
    data: request.url.includes('/checkin')
      ? { balance: 5, checkedInToday: true, checkinReward: 5, qcCostPerMinute: 0, qcMinCharge: 0, ocrCostPerImage: 2, pdfDownloadCost: 5, expiringSoonPoints: 0, nextExpiryAt: null }
      : request.url.includes('/transactions')
        ? { items: [{ id: 4, type: 'CHECKIN', points: 5, relatedJobId: null, remark: '每日签到', createdAt: '2026-12-14T12:15:17Z', expiresAt: '2027-01-13T12:15:17Z' }], total: 1, page: 0, size: 5 }
        : { balance: 5, checkedInToday: false, checkinReward: 5, qcCostPerMinute: 0, qcMinCharge: 0, ocrCostPerImage: 2, pdfDownloadCost: 5, expiringSoonPoints: 0, nextExpiryAt: null },
  }) })
  const api = c.load('@/api/points')
  const summary = await api.fetchPoints(c.token)
  assert.equal(summary.ocrCostPerImage, 2)
  assert.equal(summary.balance, 5)
  const checked = await api.checkin(c.token)
  assert.equal(checked.checkedInToday, true)
  const list = await api.fetchPointTransactions(c.token, 0, 5, 'income')
  assert.match(c.calls[2].url, /transactions\?page=0&size=5&direction=income/)
  assert.equal(list.items[0].type, 'CHECKIN')
})

test('邀请概览原样返回', async () => {
  const c = client({ respond: () => ({ code: 0, message: 'ok', data: { inviteCode: 'VXDDKK25', invitePath: '/client/index.html?invite=VXDDKK25', inviteCount: 2, todayRewardCount: 1, rewardPerInvite: 10, totalReward: 20, dailyLimit: 5, invitees: [] } }) })
  const invite = await c.load('@/api/invite').fetchInvite(c.token)
  assert.equal(c.calls[0].url, 'http://127.0.0.1:8080/api/client/invite')
  assert.equal(invite.inviteCode, 'VXDDKK25')
  assert.equal(invite.dailyLimit, 5)
})

test('法律条文是公共接口，协议清单优先走 /api/legal/list，包含第五份 user-rules', async () => {
  const list = [
    { key: 'service-agreement', title: '软件许可及服务协议', updatedAt: '2026-12-23T11:18:09.550195Z' },
    { key: 'privacy-policy', title: '隐私保护指引', updatedAt: '2026-12-23T11:18:09.628877Z' },
    { key: 'personal-info-authorization', title: '个人信息收集与使用授权书', updatedAt: '2026-12-23T11:18:09.65927Z' },
    { key: 'recording-authorization', title: '通话录音与语音识别授权协议', updatedAt: '2026-12-23T11:18:09.689794Z' },
    { key: 'user-rules', title: '用户使用规则与免责声明', updatedAt: '2026-12-23T11:18:09.715878Z' },
  ]
  const c = client({
    respond: request => request.url.endsWith('/api/legal/list')
      ? { code: 0, message: 'ok', data: list }
      : { code: 0, message: 'ok', data: { key: 'privacy-policy', title: '隐私保护指引', content: '<h1>…</h1>', updatedBy: 'admin', updatedAt: '2026-12-12T21:30:00+08:00' } },
  })
  const legal = c.load('@/api/legal')
  const doc = await legal.fetchLegal('privacy-policy')
  assert.equal(c.calls[0].url, 'http://127.0.0.1:8080/api/legal/privacy-policy')
  assert.equal(c.calls[0].header.Authorization, undefined)
  assert.equal(doc.title, '隐私保护指引')
  assert.equal(legal.isLegalKey('privacy-policy'), true)
  assert.equal(legal.isLegalKey('user-rules'), true)
  assert.equal(legal.isLegalKey('not-a-key'), false)

  const agreements = await c.load('@/api/agreement').fetchAgreements()
  const listCall = c.calls.find(call => call.url.endsWith('/api/legal/list'))
  assert.ok(listCall)
  assert.equal(listCall.header.Authorization, undefined)
  assert.equal(agreements.length, 5)
  assert.ok(agreements.some(item => item.key === 'service-agreement'))
  assert.equal(agreements.find(item => item.key === 'user-rules').title, '用户使用规则与免责声明')
})

/* ---------- 页面可编译 ---------- */

test('全部页面和组件 Vue SFC 可独立编译，不执行全局 build/typecheck/lint', () => {
  const srcRoot = path.join(__dirname, '../src')
  const collectVue = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? collectVue(full) : entry.name.endsWith('.vue') ? [full] : []
  })
  const files = [
    ...collectVue(path.join(srcRoot, 'pages')),
    ...collectVue(path.join(srcRoot, 'components')),
  ].sort()
  assert.ok(files.length >= 20, `预期至少扫描到 20 个 SFC，实际为 ${files.length}`)
  for (const filename of files) {
    const relative = path.relative(srcRoot, filename)
    const { descriptor, errors } = parse(fs.readFileSync(filename, 'utf8'), { filename })
    assert.equal(errors.length, 0, `${relative} parse failed`)
    const script = compileScript(descriptor, { id: relative })
    const result = compileTemplate({ source: descriptor.template.content, filename, id: relative, compilerOptions: { bindingMetadata: script.bindings } })
    assert.equal(result.errors.length, 0, relative)
  }
  const source = fs.readFileSync(path.join(srcRoot, 'components/SentenceItem.vue'), 'utf8')
  assert.doesNotMatch(source, /model_ids/)
  assert.doesNotMatch(source, /hit_texts/)
  assert.match(source, /sentence\.rules/)
  assert.doesNotMatch(source, /v-html/)
})
