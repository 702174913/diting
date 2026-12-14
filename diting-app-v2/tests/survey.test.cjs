const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')
const { parse, compileScript, compileTemplate } = require('@vue/compiler-sfc')

const SRC = path.join(__dirname, '../src')

const plain = value => JSON.parse(JSON.stringify(value))

const POPUP = [
  { id: 'P1', seq: 1, question: '客户是否明确表示拒绝还款？', options: [{ key: 'A', label: '是', value: 'yes' }, { key: 'B', label: '否', value: 'no' }], relatedCodes: ['A01'] },
  { id: 'P2', seq: 2, question: '外呼时间是否合规？', options: [{ key: 'A', label: '8:00-22:00', value: 'ok' }, { key: 'B', label: '其他时间', value: 'bad' }], relatedCodes: ['A02'] },
  { id: 'P3', seq: 3, question: '是否与本人通话？', options: [{ key: 'A', label: '是', value: 'yes' }, { key: 'B', label: '否', value: 'no' }, { key: 'C', label: '不确定', value: 'unknown' }], relatedCodes: ['A05', 'A06'] },
]

function transpile(source, filename) {
  return ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  } }, { fileName: filename }).outputText
}

function loadUtil(rel, injected = {}) {
  const filename = path.join(SRC, rel)
  const exports = {}
  vm.runInNewContext(transpile(fs.readFileSync(filename, 'utf8'), filename), { exports, ...injected }, { filename })
  return exports
}

/** 只装载上传页：它的依赖全部是副作用-free 的模块，可以整体打桩后直接跑 setup */
function uploadHarness(options = {}) {
  const nav = []
  const toasts = []
  const uni = {
    showToast: options => toasts.push(options.title),
    switchTab: o => nav.push(o.url),
    navigateTo: o => nav.push(o.url),
    getStorageSync: () => '',
    setStorageSync() {},
    ...options.uni,
  }
  const survey = loadUtil('utils/survey.ts')
  const deps = {
    'vue': { ...vue, onUnmounted: () => {} },
    '@dcloudio/uni-app': { onHide: () => {}, onLoad: () => {}, onShow: () => {}, onShareAppMessage: () => {} },
    '@/components/StatusBar.vue': {},
    '@/components/UploadSelection.vue': {},
    '@/components/SurveySheet.vue': {},
    '@/api/upload': {
      uploadAudio: async () => ({ id: 7, kind: 'AUDIO', durationSeconds: 60 }),
      uploadImages: async files => files.map((file, index) => ({ id: 20 + index, kind: 'IMAGE' })),
      validateAudioFile() {},
    },
    '@/api/qc': { submitAnalyze: async () => ({ id: 33, status: 'PENDING' }) },
    '@/api/points': { fetchPoints: async () => ({ balance: 100, checkedInToday: false, checkinReward: 5, qcCostPerMinute: 0, qcMinCharge: 0, ocrCostPerImage: 2, pdfDownloadCost: 5 }) },
    '@/api/request': { ApiError: class ApiError extends Error {} },
    '@/utils/audioDuration': { readAudioDurationMs: async () => 60_000 },
    '@/utils/errors': { messageOf: () => '出错了' },
    '@/stores/user': { useUserStore: () => ({ token: 'test-token', userInfo: { id: 2 }, ensureLogin: async () => true }) },
    '@/utils/choose': {
      MAX_IMAGES: 9,
      isImage: file => /\.(png|jpe?g|webp)$/i.test(file.name),
      chooseAudioFile: async () => null,
      chooseImages: async () => [],
      releaseChosenFile() {},
    },
    '@/utils/h5Auth': { requireH5Login: () => true },
    '@/utils/demo': { DEMO_MODE: false },
    '@/utils/consentGate': { hasFullAccess: () => true },
    '@/utils/share': { useShareContent: () => () => ({}) },
    '@/utils/survey': survey,
    '@/api/question': { fetchSurveyQuestions: async () => POPUP.map(item => ({ id: item.id, title: item.question, options: item.options.map(o => ({ key: o.key, label: o.label })) })) },
    ...options.deps,
  }
  const filename = path.join(SRC, 'pages/upload/index.vue')
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor, errors } = parse(source, { filename })
  assert.equal(errors.length, 0)
  const script = compileScript(descriptor, { id: 'upload' })
  const template = compileTemplate({
    source: descriptor.template.content,
    filename,
    id: 'upload',
    compilerOptions: { bindingMetadata: script.bindings },
  })
  assert.equal(template.errors.length, 0, '上传页模板编译失败')
  const exports = {}
  // 待跳转定时器只登记不自动执行：由用例决定何时推进（与 pageLifecycle 同一口径）
  const timeouts = []
  vm.runInNewContext(transpile(script.content, filename), {
    exports,
    uni,
    console,
    setTimeout: (cb) => {
      timeouts.push(cb)
      return cb
    },
    clearTimeout() {},
    require: name => deps[name] ?? {},
  }, { filename })
  const state = exports.default.setup({}, { expose() {} })
  return { state, template: descriptor.template.content, source, nav, toasts, survey, deps, timeouts,
    runTimeouts: () => {
      const pending = [...timeouts]
      timeouts.length = 0
      pending.forEach(cb => cb())
    } }
}

test('弹框题目接口没有数据时不生成任何题目', () => {
  const survey = loadUtil('utils/survey.ts')
  assert.deepEqual(Array.from(survey.buildSurveyQuestions([])), [])
  assert.equal(survey.isComplete({}, []), false)
  assert.deepEqual(Array.from(survey.toAnswerList({}, [])), [])
  assert.deepEqual({ ...survey.toPopupAnswers({}, []) }, {})
})

test('弹框题目原样搬运，畸形条目被过滤', () => {
  const survey = loadUtil('utils/survey.ts')
  const list = survey.buildSurveyQuestions([
    POPUP[0],
    { id: '', seq: 2, question: '没有ID', options: [{ key: 'A', label: '是' }] },
    { id: 'P9', seq: 3, question: '  ', options: [{ key: 'A', label: '是' }] },
    { id: 'P10', seq: 4, question: '没有选项', options: [] },
    { id: 'P11', seq: 5, question: '选项缺 key', options: [{ label: '是' }] },
    POPUP[2],
  ])
  assert.deepEqual(Array.from(list, q => q.id), ['P1', 'P3'])
  assert.equal(list[0].title, '客户是否明确表示拒绝还款？')
  assert.deepEqual(Array.from(list[0].options, o => `${o.key}${o.label}`), ['A是', 'B否'])
  assert.deepEqual(Array.from(list[1].options, o => o.key), ['A', 'B', 'C'])
})

test('作答转成 popupAnswers：题目 id -> 选项 key，按题目顺序只带已答项', () => {
  const survey = loadUtil('utils/survey.ts')
  const questions = survey.buildSurveyQuestions(POPUP)
  assert.equal(
    JSON.stringify(survey.toPopupAnswers({ P3: 'C', P1: 'B' }, questions)),
    '{"P1":"B","P3":"C"}',
  )
  assert.equal(JSON.stringify(survey.toPopupAnswers({}, questions)), '{}')
  assert.equal(survey.answeredCount({ P1: 'A' }, questions), 1)
  assert.equal(survey.isComplete({ P1: 'A', P2: 'B', P3: 'A' }, questions), true)
  assert.deepEqual(
    Array.from(survey.toAnswerList({ P2: 'A', P1: 'B' }, questions), a => `${a.questionId}${a.option}`),
    ['P1B', 'P2A'],
  )
})

test('问卷弹层：题目全在，未答完不能提交，取消/提交各自冒泡', () => {
  const filename = path.join(SRC, 'components/SurveySheet.vue')
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor, errors } = parse(source, { filename })
  assert.equal(errors.length, 0)
  const script = compileScript(descriptor, { id: 'survey' })
  const template = compileTemplate({
    source: descriptor.template.content,
    filename,
    id: 'survey',
    compilerOptions: { bindingMetadata: script.bindings },
  })
  assert.equal(template.errors.length, 0)

  const events = []
  const survey = loadUtil('utils/survey.ts')
  const questions = survey.buildSurveyQuestions(POPUP)
  const exports = {}
  vm.runInNewContext(transpile(script.content, filename), {
    exports,
    require: name => (name === 'vue' ? vue : name === '@/utils/survey' ? survey : {}),
  }, { filename })
  const component = exports.default
  const props = { visible: true, answers: {}, questions }
  const state = component.setup(props, { expose() {}, emit: (name, ...args) => events.push([name, ...args]) })
  assert.equal(state.complete.value, false)
  assert.equal(state.missing.value, 3)
  state.choose('P2', 'B')
  assert.deepEqual(events[0], ['pick', 'P2', 'B'])

  // 选项高亮与提交可用性都由 answers 驱动，不能在组件里另存一份
  const filled = component.setup({ visible: true, answers: { P1: 'A', P2: 'B', P3: 'A' }, questions }, { expose() {}, emit() {} })
  assert.equal(filled.complete.value, true)
  assert.equal(filled.missing.value, 0)
  assert.match(template.code, /answers\[question\.id\] === option\.key/)
})

test('上传页：先弹框题目、再同意，取消同意不丢答案', async () => {
  const h = uploadHarness()
  assert.equal(h.state.surveyVisible.value, false)

  // 没选文件不该弹问卷（避免空手进问卷再被退回）
  await h.state.openSurvey()
  assert.equal(h.state.surveyVisible.value, false)

  h.state.pendingFiles.value = [{ name: 'a.mp3', path: 'p1', size: 1024 }]
  await h.state.openSurvey()
  assert.equal(h.state.surveyVisible.value, true)
  assert.equal(h.state.surveyQuestions.value.length, 3)

  h.state.pickAnswer('P1', 'A')
  h.state.pickAnswer('P3', 'B')
  assert.deepEqual({ ...h.state.surveyAnswers.value }, { P1: 'A', P3: 'B' })

  h.state.submitSurvey()
  assert.equal(h.state.surveyVisible.value, false)
  assert.equal(h.state.sheetVisible.value, true)

  // 同意弹层点「再想想」：只关同意层，答案留着
  h.state.sheetVisible.value = false
  assert.deepEqual({ ...h.state.surveyAnswers.value }, { P1: 'A', P3: 'B' })

  assert.match(h.template, /@show-consent="openSurvey"/)
  assert.match(h.template, /<SurveySheet/)
  assert.match(h.template, /:answers="surveyAnswers"/)
  assert.match(h.template, /:questions="surveyQuestions"/)
})

test('题目接口失败时不打开问卷，无法进行下一步', async () => {
  const h = uploadHarness({
    deps: {
      '@/api/question': { fetchSurveyQuestions: async () => { throw new Error('network') } },
    },
  })
  h.state.pendingFiles.value = [{ name: 'a.mp3', path: 'p1', size: 1024 }]
  await h.state.openSurvey()
  assert.equal(h.state.surveyVisible.value, false)
  assert.equal(h.state.sheetVisible.value, false)
  assert.equal(h.state.surveyQuestions.value.length, 0)
})

test('演示模式：绕过登录与积分预检，但仍不真的提交', async () => {
  const h = uploadHarness({
    deps: { '@/utils/demo': { DEMO_MODE: true } },
  })
  assert.match(h.source, /DEMO_MODE/)
  assert.match(h.source, /\[demo\] 弹框答案/)
  const demoBlock = h.source.indexOf('if (DEMO_MODE)')
  const loginGate = h.source.indexOf(`if (!requireH5Login(userStore.token, 'upload'))`, demoBlock)
  assert.ok(demoBlock > 0 && loginGate > demoBlock, '演示分支必须在登录门禁之前短路')
  // 开关本身必须同时受 DEV 与环境变量约束：生产包里不可能被打开
  const demo = fs.readFileSync(path.join(SRC, 'utils/demo.ts'), 'utf8')
  assert.match(demo, /import\.meta\.env\.DEV/)
  assert.match(demo, /VITE_DEMO_MODE === 'true'/)

  // 演示模式提交：只打日志，不调上传与质检接口
  let submitted = 0
  h.deps['@/api/qc'].submitAnalyze = async () => {
    submitted++
    return { id: 1 }
  }
  h.deps['@/api/upload'].uploadAudio = async () => {
    throw new Error('演示模式不应上传')
  }
  h.state.pendingFiles.value = [{ name: 'a.mp3', path: 'p1', size: 1024 }]
  await h.state.confirmUpload()
  assert.equal(submitted, 0)
  assert.match(h.toasts.join('|'), /演示模式/)
})

test('确认上传：录音与图片分别上传后提交质检，答案随任务提交', async () => {
  const uploads = []
  const analyzeCalls = []
  const h = uploadHarness({
    deps: {
      '@/api/upload': {
        uploadAudio: async (file, token, onProgress) => {
          uploads.push(['audio', file.name])
          onProgress?.(50)
          return { id: 7, kind: 'AUDIO', durationSeconds: 60 }
        },
        uploadImages: async (files) => {
          uploads.push(['images', files.map(f => f.name)])
          return files.map((_, index) => ({ id: 20 + index, kind: 'IMAGE' }))
        },
        validateAudioFile() {},
      },
      '@/api/qc': {
        submitAnalyze: async (payload) => {
          analyzeCalls.push(payload)
          return { id: 33, status: 'PENDING' }
        },
      },
    },
  })
  h.state.pendingFiles.value = [
    { name: 'a.mp3', path: 'p1', size: 1024, durationMs: 60_000 },
    { name: '1.png', path: 'p2', size: 512 },
    { name: '2.png', path: 'p3', size: 512 },
  ]
  await h.state.openSurvey()
  h.state.pickAnswer('P1', 'B')
  h.state.submitSurvey()
  await h.state.confirmUpload()
  assert.deepEqual(uploads, [['audio', 'a.mp3'], ['images', ['1.png', '2.png']]])
  const payload = plain(analyzeCalls[0])
  assert.deepEqual(payload, {
    audioUploadId: 7,
    imageUploadIds: [20, 21],
    popupAnswers: { P1: 'B' },
  })
  // 有录音时不需要说明 OCR 说话人
  assert.equal('speaker' in payload, false)
  // 提交成功：清空待传文件并跳进新记录详情页
  assert.equal(h.state.pendingFiles.value.length, 0)
  h.runTimeouts()
  assert.equal(h.nav[0], '/pages/report/detail?id=33')
})

test('纯图片提交时允许选择 OCR 说话人，默认客服', async () => {
  const analyzeCalls = []
  const h = uploadHarness({
    deps: {
      '@/api/qc': {
        submitAnalyze: async (payload) => {
          analyzeCalls.push(payload)
          return { id: 34, status: 'PENDING' }
        },
      },
    },
  })
  h.state.pendingFiles.value = [{ name: '1.png', path: 'p2', size: 512 }]
  await h.state.openSurvey()
  h.state.submitSurvey()
  assert.equal(h.state.speaker.value, 'agent')
  h.state.speaker.value = 'customer'
  await h.state.confirmUpload()
  assert.equal(analyzeCalls[0].speaker, 'customer')
  assert.equal(analyzeCalls[0].audioUploadId, undefined)
  assert.deepEqual(plain(analyzeCalls[0].imageUploadIds), [20])
})

test('积分不足时上传被拦截，不发起上传也不提交', async () => {
  let uploadCalls = 0
  const h = uploadHarness({
    deps: {
      '@/api/points': {
        fetchPoints: async () => ({ balance: 2, checkedInToday: false, checkinReward: 5, qcCostPerMinute: 1, qcMinCharge: 0, ocrCostPerImage: 2, pdfDownloadCost: 5 }),
      },
      '@/api/upload': {
        uploadAudio: async () => { uploadCalls++; return { id: 7, kind: 'AUDIO' } },
        uploadImages: async () => [],
        validateAudioFile() {},
      },
      '@/api/qc': {
        submitAnalyze: async () => {
          throw new Error('不应提交')
        },
      },
    },
  })
  // 一段 2 分钟录音（2 分）+ 两张图（4 分）= 6 分 > 余额 2 分
  h.state.pendingFiles.value = [
    { name: 'a.mp3', path: 'p1', size: 1024, durationMs: 120_000 },
    { name: '1.png', path: 'p2', size: 512 },
    { name: '2.png', path: 'p3', size: 512 },
  ]
  await h.state.openSurvey()
  h.state.submitSurvey()
  await h.state.confirmUpload()
  assert.equal(uploadCalls, 0)
  assert.match(h.toasts.join('|'), /积分不足|本次需要 6 积分/)
})

test('质检接口返回 400 积分不足时提示后端原文，不冒充成功', async () => {
  class ApiError extends Error {
    constructor(code, message) {
      super(message)
      this.code = code
    }
  }
  const h = uploadHarness({
    deps: {
      '@/api/qc': {
        submitAnalyze: async () => {
          throw new ApiError(400, '积分不足，本次质检需要 5 积分，当前可用 2 积分')
        },
      },
      '@/api/request': { ApiError },
      '@/utils/errors': { messageOf: error => error.message },
    },
  })
  h.state.pendingFiles.value = [{ name: 'a.mp3', path: 'p1', size: 1024, durationMs: 60_000 }]
  await h.state.openSurvey()
  h.state.submitSurvey()
  await h.state.confirmUpload()
  assert.match(h.toasts.join('|'), /积分不足/)
  assert.equal(h.nav.length, 0)
})
