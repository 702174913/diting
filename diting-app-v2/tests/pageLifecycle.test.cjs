const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')
const { parse, compileScript, compileTemplate } = require('@vue/compiler-sfc')

function pageHarness(page, options = {}) {
  const hooks = {}
  const timers = new Set()
  const timeouts = new Set()
  const toasts = []
  const navigations = []
  const documents = []
  const store = { token: 'user-token', userInfo: { id: 7 }, ensureLogin: options.login || (async () => true) }
  class ApiError extends Error {
    constructor(code, message) {
      super(message)
      this.code = code
    }
  }
  let requests = 0
  const dependencies = {
    'vue': { ...vue, onUnmounted: (cb) => { hooks.onUnmounted = cb } },
    '@dcloudio/uni-app': Object.fromEntries(['onLoad', 'onShow', 'onHide', 'onUnload', 'onShareAppMessage'].map(name => [name, (cb) => { hooks[name] = cb }])),
    '@/stores/user': { useUserStore: () => store },
    '@/utils/h5Auth': { requireH5Login: () => true },
    // 冷启动授权门禁：本文件测的是上传/记录流程，按「已同意」处理
    '@/utils/consentGate': { hasFullAccess: () => true },
    '@/utils/share': { useShareContent: () => () => ({}) },
    '@/api/record': {
      fetchTaskStatus: async () => {
        requests++
        return { status: options.status || 'TRANSCRIBING' }
      },
      fetchReport: async () => ({ id: 12, taskStatus: 'COMPLETED', status: null, reportVersionId: null, sentences: [] }),
      fetchAssets: async () => [],
      fetchExportPdfBytes: async () => new Uint8Array([37, 80, 68, 70, 45]),
      fetchOriginalBytes: async () => new Uint8Array([1, 2, 3]),
      createReportToken: async () => ({ fileName: '【递听】DT-20261206-000002.pdf', viewUrl: '/api/client/qc/report/T/v.pdf', downloadUrl: '/api/client/qc/report/T/d.pdf?download=1' }),
      absoluteReportUrl: path => `https://example.test${path}`,
      validateDownloadedPdf: async () => {},
      ...options.recordApi,
    },
    '@/api/qc': {
      submitAnalyze: async () => ({ id: 88, status: 'PENDING' }),
      confirmSpeakerMapping: options.confirmSpeakerMapping || (async () => ({ id: 12 })),
      createReportToken: async () => ({ fileName: '【递听】DT-20261206-000002.pdf', viewUrl: '/api/client/qc/report/T/v.pdf', downloadUrl: '/api/client/qc/report/T/d.pdf?download=1' }),
      ...options.qcApi,
    },
    '@/api/points': { fetchPoints: async () => ({ balance: 100, checkedInToday: false, checkinReward: 5, qcCostPerMinute: 0, qcMinCharge: 0, ocrCostPerImage: 0, pdfDownloadCost: 5 }) },
    '@/api/request': { ApiError },
    '@/api/upload': {
      uploadAudio: async () => ({ id: 7, kind: 'AUDIO', durationSeconds: 60 }),
      uploadImages: async files => files.map((_, index) => ({ id: 20 + index, kind: 'IMAGE' })),
      validateAudioFile() {},
      ...options.uploadApi,
    },
    '@/api/question': { fetchSurveyQuestions: async () => [] },
    '@/utils/audioDuration': { readAudioDurationMs: options.readAudioDurationMs || (async () => 60_000) },
    '@/utils/errors': { messageOf: () => '加载失败，请重试' },
    '@/utils/choose': {
      MAX_IMAGES: 10,
      isImage: file => /\.(?:png|jpe?g|webp)$/i.test(file.name),
      releaseChosenFile() {},
      chooseAudioFile: async () => null,
      chooseImages: async () => [],
      ...options.chooseApi,
    },
  }
  const sandbox = {
    setInterval: (cb) => {
      timers.add(cb)
      return cb
    },
    clearInterval: cb => timers.delete(cb),
    // 延时任务只登记不自动执行：由用例决定何时推进（跳转时序要可观察）
    setTimeout: (cb) => {
      timeouts.add(cb)
      return cb
    },
    clearTimeout: cb => timeouts.delete(cb),
    uni: {
      showToast: options => toasts.push(options),
      // 导出/下载的进度反馈：真实 uni 两个都要有，存根必须跟上，否则 mock 比线上“宽容”
      showLoading: options => toasts.push(options),
      hideLoading() {},
      downloadFile(options) {
        documents.push(options.url)
        options.success?.({ tempFilePath: '/tmp/report.pdf', statusCode: 200 })
      },
      openDocument(options) { documents.push(`open:${options.filePath}`) },
      navigateTo: options => navigations.push(options.url),
      switchTab: options => navigations.push(options.url),
      redirectTo: options => navigations.push(options.url),
      navigateBack() {},
      setNavigationBarTitle() {},
      ...options.uni,
    },
  }
  function evaluate(source, filename) {
    const exports = {}
    const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
    vm.runInNewContext(output, { ...sandbox, exports, require: load }, { filename })
    return exports
  }
  function load(name) {
    if (dependencies[name])
      return dependencies[name]
    if (['@/utils/taskStatus', '@/utils/polling', '@/utils/reportPresentation', '@/utils/survey', '@/utils/pointsCost'].includes(name)) {
      return evaluate(fs.readFileSync(path.join(__dirname, '../src', `${name.slice(2)}.ts`), 'utf8'), name)
    }
    return {}
  }
  const filename = path.join(__dirname, `../src/pages/${page}/${page === 'report' ? 'detail' : 'index'}.vue`)
  const { descriptor, errors } = parse(fs.readFileSync(filename, 'utf8'), { filename })
  assert.equal(errors.length, 0)
  const script = compileScript(descriptor, { id: page })
  assert.equal(compileTemplate({ source: descriptor.template.content, filename, id: page, compilerOptions: { bindingMetadata: script.bindings } }).errors.length, 0)
  const component = evaluate(script.content, filename).default
  const state = component.setup({}, { expose() {} })
  /** 推进登记的延时任务（上传成功后的跳转靠它触发） */
  function runTimeouts() {
    const pending = [...timeouts]
    timeouts.clear()
    pending.forEach(cb => cb())
  }
  return {
    hooks,
    timers,
    timeouts,
    runTimeouts,
    state,
    ApiError,
    requests: () => requests,
    toasts,
    navigations,
    documents,
    template: descriptor.template.content,
  }
}

const flush = () => new Promise(resolve => setImmediate(resolve))

test('提交失败（网络丢失响应）后文件保留可重试，不冒充成功', async () => {
  let attempts = 0
  const h = pageHarness('upload', {
    qcApi: {
      submitAnalyze: async () => {
        attempts++
        if (attempts === 1) {
          throw new Error('response lost')
        }
        return { id: 88, status: 'PENDING' }
      },
    },
  })
  h.state.pendingFiles.value = [{ name: 'a.mp3', path: 'memory/audio', size: 123 }]
  await h.state.confirmUpload()
  assert.equal(attempts, 1)
  // 失败不清理待传文件，用户可直接重试
  assert.equal(h.state.pendingFiles.value.length, 1)
  assert.match(h.toasts.at(-1).title, /加载失败|网络/)
  await h.state.confirmUpload()
  assert.equal(attempts, 2)
  assert.equal(h.state.pendingFiles.value.length, 0)
  h.runTimeouts()
  assert.deepEqual(h.navigations, ['/pages/report/detail?id=88'])
})

test('报告仅对404显示不存在，网络错误保留重试入口', async () => {
  let error
  const h = pageHarness('report', {
    recordApi: {
      fetchReport: async () => {
        throw error
      },
    },
  })
  error = new h.ApiError(503, 'unavailable')
  await h.state.loadReport(12)
  assert.match(h.state.loadError.value, /重试/)
  assert.equal(h.state.report.value, null)
  error = new h.ApiError(404, 'missing')
  await h.state.loadReport(12)
  assert.equal(h.state.loadError.value, '')
  assert.match(h.template, /@click="retryReport"/)
})

test('导出 PDF：点击即领 report-token 并按完整地址下载', async () => {
  const h = pageHarness('report')
  h.state.report.value = { id: 12, reportNo: 'DT-20261206-12', reportVersionId: 4, status: 'PUBLISHED', latestStatus: 'PUBLISHED', taskStatus: 'COMPLETED' }
  await h.state.exportReport(false)
  // 先按短链地址下载，再打开下载到的临时文件
  assert.deepEqual(h.documents, [
    'https://example.test/api/client/qc/report/T/d.pdf?download=1',
    'open:/tmp/report.pdf',
  ])
  assert.ok(h.toasts.some(item => item.title === '正在生成…'))
  assert.ok(h.toasts.some(item => item.title === '正在下载…'))
})

test('未发布的报告不能导出，不假报成功', async () => {
  const h = pageHarness('report')
  h.state.report.value = { id: 12, status: null, reportVersionId: null, taskStatus: 'TRANSCRIBING' }
  await h.state.exportReport(false)
  assert.equal(h.documents.length, 0)
  assert.match(h.toasts.at(-1).title, /完成后才能保存/)
})

test('记录页 WAITING_SPEAKER 停止轮询并展示说话人确认卡', async () => {
  const h = pageHarness('report', {
    status: 'WAITING_SPEAKER',
    recordApi: {
      fetchReport: async () => ({
        id: 12, taskStatus: 'WAITING_SPEAKER', status: null, reportVersionId: null,
        needsSpeakerMapping: true,
        speakers: [
          { speakerId: '1', sampleText: '你好', summary: '', segmentCount: 2 },
          { speakerId: '2', sampleText: '喂', summary: '', segmentCount: 2 },
        ],
      }),
      fetchAssets: async () => [],
    },
  })
  await h.hooks.onLoad({ id: '12' })
  h.hooks.onShow()
  // 直接推进一次轮询：立即 tick 的异步链在 setImmediate 前就应完成
  await flush()
  assert.equal(h.state.taskStatus.value, 'WAITING_SPEAKER',
    `taskStatus=${h.state.taskStatus.value} timers=${h.timers.size}`)
  // 等待确认说话人：轮询停掉，交给用户动作
  assert.equal(h.timers.size, 0, `timers=${h.timers.size} taskStatus=${h.state.taskStatus.value}`)
  assert.equal(h.state.waitingSpeakers.value, true)
  assert.match(h.template, /确认角色，开始质检/)
  h.hooks.onUnload()
})

test('确认说话人后轮询重启并拉最新状态', async () => {
  const mappings = []
  const statusCalls = []
  let status = 'WAITING_SPEAKER'
  const h = pageHarness('report', {
    recordApi: {
      fetchTaskStatus: async () => {
        statusCalls.push(status)
        return { status }
      },
      fetchReport: async () => ({
        id: 12, taskStatus: status, status: null, reportVersionId: null,
        needsSpeakerMapping: status === 'WAITING_SPEAKER',
        speakers: [{ speakerId: '1', sampleText: '你好', summary: '', segmentCount: 2 }],
      }),
      fetchAssets: async () => [],
    },
    qcApi: {
      confirmSpeakerMapping: async (id, mapping) => {
        mappings.push({ id, mapping })
        status = 'TRANSCRIBING'
        return { id }
      },
    },
  })
  await h.hooks.onLoad({ id: '12' })
  h.hooks.onShow()
  await flush()
  // 直接推进一次轮询：等待确认说话人是暂停点，tick 后定时器必须清空
  await h.state.polling.tick()
  await flush()
  assert.equal(h.timers.size, 0,
    `timers=${h.timers.size} taskStatus=${h.state.taskStatus.value} picks=${JSON.stringify(h.state.speakerPicks.value)} statusCalls=${JSON.stringify(statusCalls)}`)
  assert.deepEqual({ ...h.state.speakerPicks.value }, { '1': 'agent' })

  await h.state.confirmSpeakers()
  // mapping 对象来自 setup 实例的 realm，经 JSON 往返后再比较结构
  assert.deepEqual(JSON.parse(JSON.stringify(mappings)), [{ id: 12, mapping: { '1': 'agent' } }])
  // 确认动作显式重启轮询：任务继续推进
  assert.equal(h.timers.size, 1)
  h.hooks.onUnload()
})

test('录音与图片可以一起交：选一种不清空另一种', async () => {
  const released = []
  const h = pageHarness('upload', {
    chooseApi: {
      releaseChosenFile: file => released.push(file.path),
      chooseAudioFile: async () => ({ name: 'call.m4a', path: 'blob:audio', size: 20 }),
    },
  })

  // 已有图片时选录音：录音排在最前，图片照旧保留，摘要同时列出两类
  h.state.pendingFiles.value = [{ name: '1.png', path: 'blob:img', size: 10 }]
  await h.state.chooseFile()
  assert.equal(h.state.pendingFiles.value.map(file => file.name).join(','), 'call.m4a,1.png')
  assert.equal(h.state.pendingSummary.value, '录音 1 个（call.m4a），图片 1 张')
  assert.deepEqual(released, [])
})

test('选中超长录音立即拦截，保留之前的文件且不上传', async () => {
  const released = []
  const h = pageHarness('upload', {
    chooseApi: {
      chooseAudioFile: async () => ({ name: 'long.mp3', path: 'blob:long', size: 100 }),
      releaseChosenFile: file => released.push(file.path),
    },
    readAudioDurationMs: async () => 1_200_001,
  })
  h.state.pendingFiles.value = [{ name: 'old.mp3', path: 'blob:old', size: 100, durationMs: 10_000 }]
  await h.state.chooseFile()
  assert.equal(h.state.pendingFiles.value[0].name, 'old.mp3')
  assert.deepEqual(released, ['blob:long'])
  assert.match(h.toasts.at(-1).title, /超过 20 分钟/)
})

test('提交任务时带上弹框作答；答案提交后清空', async () => {
  const submissions = []
  const h = pageHarness('upload', {
    qcApi: {
      submitAnalyze: async (payload) => {
        submissions.push(payload)
        return { id: 88, status: 'PENDING' }
      },
    },
  })
  h.state.pendingFiles.value = [{ name: 'call.mp3', path: 'blob:call', size: 100, durationMs: 600_000 }]
  h.state.surveyQuestions.value = [
    { id: 'P1', title: '第一题', options: [{ key: 'A', label: '是' }] },
    { id: 'P5', title: '第五题', options: [{ key: 'C', label: '不确定' }] },
  ]
  h.state.surveyAnswers.value = { P1: 'A', P5: 'C' }
  await h.state.confirmUpload()
  const payload = JSON.parse(JSON.stringify(submissions[0]))
  assert.deepEqual(payload, {
    audioUploadId: 7,
    imageUploadIds: [],
    popupAnswers: { P1: 'A', P5: 'C' },
  })
  // 有录音时不需要说明 OCR 说话人
  assert.equal('speaker' in payload, false)
  assert.deepEqual({ ...h.state.surveyAnswers.value }, {})
})

test('时长无法读取时拒绝上传，不伪装为合格录音', async () => {
  let uploadCalls = 0
  const h = pageHarness('upload', {
    readAudioDurationMs: async () => { throw new Error('无法读取录音时长，请换文件') },
    uploadApi: {
      uploadAudio: async () => { uploadCalls++; return { id: 1 } },
    },
  })
  h.state.pendingFiles.value = [{ name: 'bad.amr', path: 'memory/bad', size: 123 }]
  await h.state.confirmUpload()
  assert.equal(uploadCalls, 0)
  assert.match(h.toasts.at(-1).title, /无法读取录音时长/)
})

test('本地解析器返回 null（如 WAV/AAC 等非 MP3/M4A 格式）时放行，交给服务端复核', async () => {
  let uploadCalls = 0
  const h = pageHarness('upload', {
    readAudioDurationMs: async () => null,
    uploadApi: {
      uploadAudio: async () => { uploadCalls++; return { id: 9 } },
    },
  })
  h.state.pendingFiles.value = [{ name: 'call.wav', path: 'memory/call.wav', size: 1024 }]
  await h.state.confirmUpload()
  assert.equal(uploadCalls, 1)
})

test('上传页不再内联进度：提交完只负责提示与跳转', async () => {
  const h = pageHarness('upload')
  await flush()
  assert.equal(h.timers.size, 0)
  assert.doesNotMatch(h.template, /<ProcessingCard/)
})

test('上传成功后先提示再进新记录详情页', async () => {
  const h = pageHarness('upload')
  h.state.pendingFiles.value = [{ name: 'audio.m4a', path: 'memory/audio', size: 123 }]
  await h.state.confirmUpload()
  assert.equal(h.state.pendingFiles.value.length, 0)
  assert.equal(h.navigations.length, 0)
  assert.deepEqual(
    { title: h.toasts[0].title, icon: h.toasts[0].icon },
    { title: '上传成功', icon: 'success' },
  )
  h.runTimeouts()
  assert.deepEqual(h.navigations, ['/pages/report/detail?id=88'])
  h.hooks.onUnmounted()
})

test('提示期间被切走就不弹跳：待跳转的定时器随页面隐藏撤回', async () => {
  const h = pageHarness('upload')
  h.state.pendingFiles.value = [{ name: 'audio.m4a', path: 'memory/audio', size: 123 }]
  await h.state.confirmUpload()
  h.hooks.onHide()
  h.runTimeouts()
  assert.deepEqual(h.navigations, [])
})

test('进度页只做重定向：编译通过、不发请求、不动登录态', async () => {
  const h = pageHarness('progress')
  h.hooks.onLoad({ id: '12' })
  assert.deepEqual(h.navigations, ['/pages/report/detail?id=12'])
  assert.equal(h.requests(), 0)
  assert.equal(h.timers.size, 0)
})

test('记录页隐藏后登录异步续体不得启动轮询', async () => {
  let resolveLogin
  const h = pageHarness('report', {
    login: () => new Promise((resolve) => {
      resolveLogin = resolve
    }),
    recordApi: {
      fetchReport: async () => ({ id: 12, taskStatus: 'TRANSCRIBING', status: null, reportVersionId: null }),
      fetchAssets: async () => [],
    },
  })
  const loading = h.hooks.onLoad({ id: '12' })
  h.hooks.onShow()
  h.hooks.onHide()
  resolveLogin(true)
  await loading
  await flush()
  assert.equal(h.timers.size, 0)
  assert.equal(h.requests(), 0)
  h.hooks.onShow()
  await flush()
  assert.equal(h.timers.size, 1)
  assert.equal(h.requests(), 1)
  h.hooks.onUnload()
})

test('记录页处理中只给进度，完成后自动拉正式报告并停轮询', async () => {
  let status = 'TRANSCRIBING'
  let reports = 0
  const h = pageHarness('report', {
    recordApi: {
      fetchTaskStatus: async () => ({ status, durationSec: 41 }),
      fetchReport: async () => {
        reports++
        return {
          id: 12,
          taskStatus: status,
          status: status === 'COMPLETED' ? 'PUBLISHED' : null,
          reportVersionId: status === 'COMPLETED' ? 3 : null,
        }
      },
      fetchAssets: async () => [],
    },
  })
  await h.hooks.onLoad({ id: '12' })
  h.hooks.onShow()
  await flush()
  assert.equal(h.state.taskStatus.value, 'TRANSCRIBING')
  assert.equal(h.state.running.value, true)
  assert.match(h.template, /<ProcessingCard/)
  assert.equal(h.state.cardDurationSec.value, 41)
  assert.equal(reports, 1)
  assert.equal(h.timers.size, 1)

  status = 'COMPLETED'
  await h.state.polling.tick()
  await flush()
  assert.equal(h.state.running.value, false)
  assert.equal(reports, 2)
  assert.equal(h.timers.size, 0)
  h.hooks.onUnload()
})

test('记录在别处被删除后，处理中的页面不留下旧内容', async () => {
  let status = 'TRANSCRIBING'
  const h = pageHarness('report', {
    recordApi: {
      fetchTaskStatus: async () => ({ status }),
      fetchReport: async () => ({ id: 12, taskStatus: status, status: null, reportVersionId: null, sentences: [] }),
      fetchAssets: async () => [],
    },
  })
  await h.hooks.onLoad({ id: '12' })
  h.hooks.onShow()
  await flush()
  assert.equal(h.state.running.value, true)

  status = 'DELETED'
  await h.state.polling.tick()
  await flush()
  assert.equal(h.state.running.value, false)
  assert.equal(h.state.report.value, null)
  assert.equal(h.timers.size, 0)
  h.hooks.onUnload()
})
