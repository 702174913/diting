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

function loadPointsCost() {
  const chooseFile = path.join(SRC, 'utils/choose.ts')
  const chooseExports = {}
  vm.runInNewContext(transpile(fs.readFileSync(chooseFile, 'utf8'), chooseFile), { exports: chooseExports }, { filename: chooseFile })

  const costFile = path.join(SRC, 'utils/pointsCost.ts')
  const costExports = {}
  vm.runInNewContext(transpile(fs.readFileSync(costFile, 'utf8'), costFile), {
    exports: costExports,
    require: name => (name === '@/utils/choose' ? chooseExports : {}),
  }, { filename: costFile })
  return costExports
}

function setupConsentSheet(props) {
  const filename = path.join(SRC, 'components/ConsentSheet.vue')
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor, errors } = parse(source, { filename })
  assert.equal(errors.length, 0)
  const script = compileScript(descriptor, { id: 'consent-sheet' })
  const template = compileTemplate({
    source: descriptor.template.content,
    filename,
    id: 'consent-sheet',
    compilerOptions: { bindingMetadata: script.bindings },
  })
  assert.equal(template.errors.length, 0)

  const exports = {}
  vm.runInNewContext(transpile(script.content, filename), {
    exports,
    require: name => (name === 'vue' ? vue : {}),
  }, { filename })
  const state = exports.default.setup(props, { expose() {}, emit() {} })
  return { state, template: descriptor.template.content }
}

const basePoints = {
  balance: 20,
  checkedInToday: false,
  checkinReward: 5,
  qcCostPerMinute: 2,
  qcMinCharge: 3,
  ocrCostPerImage: 2,
  pdfDownloadCost: 5,
  expiringSoonPoints: 0,
  nextExpiryAt: null,
}

test('质检积分估算：录音按分钟向上取整并受最低扣费保底，图片按张累加', () => {
  const { estimateQcCost } = loadPointsCost()

  // 45 秒 -> 1 分钟，1 * 2 = 2 < 最低扣费 3 -> 录音收 3 分；2 张图 * 2 = 4 分 -> 总计 7 分
  const mixed = estimateQcCost([
    { name: 'call.mp3', path: 'p1', size: 1000, durationMs: 45_000 },
    { name: '1.png', path: 'p2', size: 500 },
    { name: '2.jpg', path: 'p3', size: 500 },
  ], basePoints)
  assert.equal(mixed.audioMinutes, 1)
  assert.equal(mixed.audioCost, 3)
  assert.equal(mixed.imageCount, 2)
  assert.equal(mixed.imageCost, 4)
  assert.equal(mixed.totalCost, 7)
  assert.equal(mixed.audioDurationUnknown, false)
  assert.equal(mixed.insufficient, false)
  assert.equal(mixed.breakdown.length, 2)

  // 61 秒 -> 2 分钟，2 * 2 = 4 > 最低扣费 3 -> 录音收 4 分
  const overOneMin = estimateQcCost([
    { name: 'call.m4a', path: 'p1', size: 1000, durationMs: 61_000 },
  ], basePoints)
  assert.equal(overOneMin.audioMinutes, 2)
  assert.equal(overOneMin.audioCost, 4)
  assert.equal(overOneMin.totalCost, 4)
})

test('质检积分估算：纯图片只收图片识别费用，余额不足时标出 insufficient', () => {
  const { estimateQcCost } = loadPointsCost()

  const imagesOnly = estimateQcCost([
    { name: '1.png', path: 'p1', size: 500 },
    { name: '2.png', path: 'p2', size: 500 },
    { name: '3.png', path: 'p3', size: 500 },
  ], { ...basePoints, balance: 4 })
  assert.equal(imagesOnly.hasAudio, false)
  assert.equal(imagesOnly.audioCost, 0)
  assert.equal(imagesOnly.imageCost, 6)
  assert.equal(imagesOnly.totalCost, 6)
  assert.equal(imagesOnly.insufficient, true)
})

test('质检积分估算：录音本地时长未知时按费率给出提示，免费费率不误报未知', () => {
  const { estimateQcCost } = loadPointsCost()

  const unknownWithRate = estimateQcCost([
    { name: 'call.wav', path: 'p1', size: 1000 },
    { name: '1.png', path: 'p2', size: 500 },
  ], basePoints)
  assert.equal(unknownWithRate.audioDurationUnknown, true)
  assert.equal(unknownWithRate.audioMinutes, null)
  assert.equal(unknownWithRate.audioCost, 3)
  assert.equal(unknownWithRate.totalCost, 5)
  assert.match(unknownWithRate.breakdown[0], /实际时长/)

  const unknownZeroRate = estimateQcCost([
    { name: 'call.wav', path: 'p1', size: 1000 },
  ], { ...basePoints, qcCostPerMinute: 0, qcMinCharge: 0, balance: 0 })
  assert.equal(unknownZeroRate.audioDurationUnknown, false)
  assert.equal(unknownZeroRate.totalCost, 0)
  assert.equal(unknownZeroRate.insufficient, false)
})

test('质检积分估算：firstAudioFree 为 true 时录音时长费为 0，图片照常计费', () => {
  const { estimateQcCost } = loadPointsCost()
  const freeFirst = estimateQcCost([
    { name: 'call.mp3', path: 'p1', size: 1000, durationMs: 180_000 },
    { name: '1.png', path: 'p2', size: 500 },
  ], { ...basePoints, firstAudioFree: true })
  assert.equal(freeFirst.firstAudioFree, true)
  assert.equal(freeFirst.audioMinutes, 3)
  assert.equal(freeFirst.audioCost, 0)
  assert.equal(freeFirst.imageCost, 2)
  assert.equal(freeFirst.totalCost, 2)
  assert.match(freeFirst.breakdown[0], /录音 3 分钟：0 积分/)

  const paid = estimateQcCost([
    { name: 'call.mp3', path: 'p1', size: 1000, durationMs: 180_000 },
  ], { ...basePoints, firstAudioFree: false })
  assert.equal(paid.audioCost, 6)
  assert.equal(paid.totalCost, 6)
})

test('确认弹层根据积分估算展示消耗数量、免费态、未知时长与余额不足态', () => {
  const { estimateQcCost } = loadPointsCost()

  const paid = estimateQcCost([
    { name: '1.png', path: 'p1', size: 500 },
    { name: '2.png', path: 'p2', size: 500 },
  ], basePoints)
  const paidSheet = setupConsentSheet({ visible: true, filename: '图片 2 张', costEstimate: paid })
  assert.equal(paidSheet.state.costHeadline.value, '4 积分')
  assert.equal(paidSheet.state.confirmLabel.value, '确认消耗 4 积分并上传')
  assert.match(paidSheet.template, /本次消耗积分/)

  const free = estimateQcCost([
    { name: 'call.mp3', path: 'p1', size: 500, durationMs: 60_000 },
  ], { ...basePoints, qcCostPerMinute: 0, qcMinCharge: 0 })
  const freeSheet = setupConsentSheet({ visible: true, filename: '录音 1 个', costEstimate: free })
  assert.equal(freeSheet.state.costHeadline.value, '0 积分')
  assert.equal(freeSheet.state.confirmLabel.value, '同意并上传')

  const poor = estimateQcCost([
    { name: '1.png', path: 'p1', size: 500 },
    { name: '2.png', path: 'p2', size: 500 },
  ], { ...basePoints, balance: 1 })
  const poorSheet = setupConsentSheet({ visible: true, filename: '图片 2 张', costEstimate: poor })
  assert.equal(poorSheet.state.confirmLabel.value, '积分不足，无法提交')

  const fallbackSheet = setupConsentSheet({ visible: true, filename: '录音 1 个', costEstimate: null })
  assert.equal(fallbackSheet.state.costHeadline.value, '以提交时核算为准')
  assert.equal(fallbackSheet.state.confirmLabel.value, '同意并上传')
})

test('上传页在打开确认弹层前预拉积分并透传估算结果给选择区组件', async () => {
  const pointsCost = loadPointsCost()
  const chooseStub = {
    MAX_IMAGES: 10,
    isImage: file => /\.(?:png|jpe?g|webp)$/i.test(file.name),
    chooseAudioFile: async () => null,
    chooseImages: async () => [],
    releaseChosenFile() {},
  }
  const deps = {
    'vue': { ...vue, onUnmounted: () => {} },
    '@dcloudio/uni-app': { onHide: () => {}, onLoad: () => {}, onShow: () => {}, onShareAppMessage: () => {} },
    '@/components/StatusBar.vue': {},
    '@/components/UploadSelection.vue': {},
    '@/components/SurveySheet.vue': {},
    '@/api/upload': { uploadAudio: async () => ({ id: 1 }), uploadImages: async () => [], validateAudioFile() {} },
    '@/api/qc': { submitAnalyze: async () => ({ id: 1 }) },
    '@/api/points': { fetchPoints: async () => basePoints },
    '@/api/request': { ApiError: class ApiError extends Error {} },
    '@/api/question': { fetchSurveyQuestions: async () => [] },
    '@/utils/audioDuration': { readAudioDurationMs: async () => 60_000 },
    '@/utils/errors': { messageOf: () => '失败' },
    '@/stores/user': { useUserStore: () => ({ token: 'tok', userInfo: { id: 1 }, ensureLogin: async () => true }) },
    '@/utils/choose': chooseStub,
    '@/utils/pointsCost': pointsCost,
    '@/utils/h5Auth': { requireH5Login: () => true },
    '@/utils/consentGate': { hasFullAccess: () => true },
    '@/utils/share': { useShareContent: () => () => ({}) },
    '@/utils/survey': { toPopupAnswers: () => ({}) },
  }
  const filename = path.join(SRC, 'pages/upload/index.vue')
  const { descriptor, errors } = parse(fs.readFileSync(filename, 'utf8'), { filename })
  assert.equal(errors.length, 0)
  const script = compileScript(descriptor, { id: 'upload-cost' })
  assert.equal(compileTemplate({ source: descriptor.template.content, filename, id: 'upload-cost', compilerOptions: { bindingMetadata: script.bindings } }).errors.length, 0)
  const exports = {}
  vm.runInNewContext(transpile(script.content, filename), {
    exports,
    uni: { showToast() {}, navigateTo() {}, switchTab() {} },
    setTimeout,
    clearTimeout,
    require: name => deps[name] ?? {},
  }, { filename })
  const state = exports.default.setup({}, { expose() {} })

  state.pendingFiles.value = [
    { name: 'call.mp3', path: 'p1', size: 1000, durationMs: 120_000 },
    { name: '1.png', path: 'p2', size: 500 },
  ]
  await state.openSurvey()
  state.submitSurvey()
  assert.equal(state.sheetVisible.value, true)
  // 2 分钟录音（4 分）+ 1 张图（2 分）= 6 分
  assert.equal(state.costEstimate.value?.totalCost, 6)
  assert.equal(state.costEstimate.value?.balance, 20)
  assert.match(descriptor.template.content, /:cost-estimate="costEstimate"/)
})
