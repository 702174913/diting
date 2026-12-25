const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const vm = require('node:vm')
const ts = require('typescript')
const { parse, compileScript } = require('@vue/compiler-sfc')

const SRC = path.join(__dirname, '../src')
const read = rel => fs.readFileSync(path.join(SRC, rel), 'utf8')

/** 安全剥离 JSONC 的行注释/块注释，不破坏字符串字面量内的 `//`（如 URL） */
function stripJsonComments(input) {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    const next = input[i + 1]
    if (inString) {
      out += ch
      if (escaped) {
        escaped = false
      }
      else if (ch === '\\') {
        escaped = true
      }
      else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
    }
    else if (ch === '/' && next === '/') {
      while (i < input.length && input[i] !== '\n') {
        i++
      }
      if (i < input.length) {
        out += '\n'
      }
    }
    else if (ch === '/' && next === '*') {
      i += 2
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) {
        i++
      }
      i++
    }
    else {
      out += ch
    }
  }
  return out
}

test('品牌名统一为递听，页面标签与标题同步调整', () => {
  const pages = JSON.parse(stripJsonComments(read('pages.json')))
  assert.deepEqual(pages.tabBar.list.map(item => item.text), ['首页', '上传', '记录', '我的'])
  assert.equal(pages.pages.find(page => page.path === 'pages/about/index').style.navigationBarTitleText, '我的')
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : /\.(?:vue|ts|json)$/.test(entry.name) ? [full] : []
  })
  for (const file of walk(SRC)) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /谛听/, `${path.relative(SRC, file)} 仍有“谛听”`)
  }
})

test('上传与确认弹层去掉免费文案、承诺列表、关于你的录音并更新规格', () => {
  const upload = read('pages/upload/index.vue')
  const selection = read('components/UploadSelection.vue')
  const consent = read('components/ConsentSheet.vue')
  const cost = read('utils/pointsCost.ts')
  const choose = read('utils/choose.ts')
  assert.match(upload, /MAX_AUDIO_SECONDS = 1200/)
  assert.match(upload, /催收方/)
  assert.match(upload, /被催收方/)
  assert.doesNotMatch(selection, /关于你的录音|拿得出手|一句不落，方言和嘈杂环境也能处理|不超过 200MB/)
  assert.match(selection, /部分方言和嘈杂环境也能处理/)
  assert.match(selection, /单个录音文件不超过 20 分钟/)
  assert.match(selection, /单次录音文件最多 1 段，单次图片最多/)
  assert.match(selection, /static\/logo\.png/)
  assert.doesNotMatch(consent, /本次免费|同意并免费上传|const promises/)
  assert.doesNotMatch(cost, /免费/)
  assert.match(choose, /MAX_IMAGES = 10/)
  const history = read('pages/history/index.vue')
  assert.match(history, /deleteRecording/)
  assert.match(history, /@longpress="remove\(record\)"/)
})

test('规则展示去掉序号和英文状态，仅保留中文规则名', () => {
  const filename = path.join(SRC, 'components/RuleList.vue')
  const source = read('components/RuleList.vue')
  const { descriptor, errors } = parse(source, { filename })
  assert.equal(errors.length, 0)
  const script = compileScript(descriptor, { id: 'rule-list-behavior' })
  const code = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText
  const vue = require('vue')
  const exports = {}
  vm.runInNewContext(code, { exports, require: name => (name === 'vue' ? vue : {}) }, { filename })
  const { ruleName } = exports.default.setup({ rules: [] }, { expose() {} })

  assert.equal(ruleName({ violationName: 'A05/A06 恐吓威胁' }), '恐吓威胁')
  assert.equal(ruleName({ violationName: 'A05：言语侮辱' }), '言语侮辱')
  assert.equal(ruleName({ violationName: 'A05-1 过度催收' }), '过度催收')
  assert.equal(ruleName({ violationName: 'A05 · violation' }), '命中规则')
  assert.equal(ruleName({ violationName: 'B02 诱导借新还旧 · WARNING_FLAG' }), '诱导借新还旧')
  // 中间的英文/编号不得被误删
  assert.equal(ruleName({ violationName: '违规涉及 A05 条款说明' }), '违规涉及 A05 条款说明')
  assert.equal(ruleName({ violationName: '含 APP 短信催收提醒' }), '含 APP 短信催收提醒')
  assert.doesNotMatch(source, /serialNumber|violationType|f-rule-type/)
})

test('我的页、引导页与首页完成文案删改和邀请分享入口', () => {
  const about = read('pages/about/index.vue')
  const welcome = read('pages/welcome/index.vue')
  const guide = read('components/GuideScreen.vue')
  const home = read('pages/home/index.vue')
  assert.doesNotMatch(about, /不承诺结果|数据与隐私|录音会保存多久|别人会知道我用过吗|这份记录一定能派上用场/)
  assert.match(about, /<text class="greet-who">我的<\/text>/)
  assert.match(about, /q: '这份分析报告能当成证据用吗？'/)
  assert.match(about, /不具有证据效力/)
  assert.doesNotMatch(about, /这段录音能当成证据用吗/)
  assert.match(about, /邀请您体验并注册使用“递听”催收录音质检服务/)
  assert.match(about, /open-type="share"/)
  assert.doesNotMatch(welcome, /第一次免费/)
  assert.match(guide, /legend: '要拿走就导出 PDF'/)
  assert.match(home, /只判断哪句话可能有问题/)
  assert.match(home, /static\/logo\.png/)
})
