<script setup lang="ts">
/**
 * Tab 2「上传」——转化最关键的一屏。
 * 定稿要求把「交出去会发生什么」讲在前面：三步说明，
 * 再给一个唯一的主行动按钮。
 *
 * 本页只负责「交出去」：弹框题目（后端下发）→ 同意条款 → 上传 → 提交质检，
 * 提交成功直接进 pages/report/detail 看进度。
 */
import { onHide, onShareAppMessage, onShow } from '@dcloudio/uni-app'
import { computed, onUnmounted, ref } from 'vue'
import StatusBar from '@/components/StatusBar.vue'
import UploadSelection from '@/components/UploadSelection.vue'
import {
  uploadAudio,
  uploadImages,
  validateAudioFile,
} from '@/api/upload'
import { submitAnalyze } from '@/api/qc'
import { ApiError } from '@/api/request'
import { fetchSurveyQuestions } from '@/api/question'
import { readAudioDurationMs } from '@/utils/audioDuration'
import { messageOf } from '@/utils/errors'
import { useUserStore } from '@/stores/user'
import type { ChosenFile } from '@/utils/choose'
import { MAX_IMAGES, chooseAudioFile, chooseImages, isImage, releaseChosenFile } from '@/utils/choose'
import shieldSage from '@/static/icons/shield-sage.png'
import SurveySheet from '@/components/SurveySheet.vue'
import { requireH5Login } from '@/utils/h5Auth'
import { hasFullAccess } from '@/utils/consentGate'
import type { SurveyPicks, SurveyQuestion } from '@/utils/survey'
import { toPopupAnswers } from '@/utils/survey'
import { useShareContent } from '@/utils/share'
import { fetchPoints } from '@/api/points'
import type { PointsSummary } from '@/types/api'
import { estimateQcCost } from '@/utils/pointsCost'

const userStore = useUserStore()

// #ifdef MP-WEIXIN
onShareAppMessage(useShareContent('/pages/home/index', '递听 · 那段通话，有人替你再听一遍'))
// #endif

/** 服务端录音最长时长（upload.audio.max-duration-seconds，默认 1200 秒 = 20 分钟） */
const MAX_AUDIO_SECONDS = 1200

const sheetVisible = ref(false)
/**
 * 本次要提交的文件：录音最多一段，图片最多 10 张，两者可以一起交。
 * 数组里录音恒在最前，其余按下标即图片在记录里的顺序。
 */
const pendingFiles = ref<ChosenFile[]>([])
const busy = ref(false)
/** 上传阶段文案：拿不到百分比时只显示状态，不造进度条 */
const uploadStage = ref('')
const uploadPercent = ref<number | null>(null)

/**
 * 冷启动授权门禁：没同意条款时，选文件与提交都先引导去授权页。
 * 只拦「要动数据」的动作，浏览首页/记录不受影响——这是产品定的「允许浏览，功能受限」。
 */
function ensureConsent(): boolean {
  if (hasFullAccess()) {
    return true
  }
  uni.navigateTo({ url: '/pages/consent/index' })
  return false
}

const audioSelected = computed(() => pendingFiles.value.find(file => !isImage(file)) ?? null)
const imageSelected = computed(() => pendingFiles.value.filter(isImage))

/** 同意弹层上的一句话摘要：说清这次要交出去什么（可能录音、图片都有） */
const pendingSummary = computed(() => {
  const parts: string[] = []
  if (audioSelected.value) {
    parts.push(`录音 1 个（${audioSelected.value.name}）`)
  }
  const count = imageSelected.value.length
  if (count > 0) {
    parts.push(`图片 ${count} 张`)
  }
  return parts.join('，')
})

/** 纯图片任务时，OCR 文本默认按催收方说话；这里允许提交前改成被催收方 */
const speaker = ref<'agent' | 'customer'>('agent')

/** 录音恒在最前，图片保持原有顺序；两类同批提交，互不覆盖。 */
function composePending(audio: ChosenFile | null, images: ChosenFile[]): ChosenFile[] {
  return audio ? [audio, ...images] : [...images]
}

function canChangeFiles() {
  return !busy.value
}

function routeToPhoneAuth() {
  if (typeof userStore.routeToPhoneAuth === 'function') {
    userStore.routeToPhoneAuth({ force: true })
  }
  else {
    uni.navigateTo({ url: '/pages/phone-auth/index' })
  }
}

/** 选录音：替换已选的那一段，已选图片照旧带上，两类可以一起交 */
async function chooseFile() {
  if (!canChangeFiles() || !ensureConsent() || !requireH5Login(userStore.token, 'upload')) {
    return
  }
  let file: ChosenFile | null = null
  busy.value = true
  try {
    // #ifndef H5
    const signed = await userStore.ensureLogin()
    if (!signed) {
      uni.showToast({ title: '请先登录后再上传', icon: 'none' })
      return
    }
    if (userStore.needsPhoneAuth) {
      routeToPhoneAuth()
      return
    }
    // #endif
    // H5 文件选择器必须在点击事件的用户激活期内立即打开，不能先 await 网络预检。
    file = await chooseAudioFile()
    uploadStage.value = '正在检查录音时长…'
    validateAudioFile(file)
    if (!(await checkAudioLimit(file))) {
      releaseChosenFile(file)
      return
    }
    if (audioSelected.value) {
      releaseChosenFile(audioSelected.value)
    }
    pendingFiles.value = composePending(file, imageSelected.value)
  }
  catch (error) {
    if (file) {
      releaseChosenFile(file)
    }
    if (error instanceof Error && error.message !== '已取消选择' && error.message) {
      uni.showToast({ title: error.message, icon: 'none' })
    }
  }
  finally {
    busy.value = false
    uploadStage.value = ''
  }
}

/** 选图片：最多 10 张，可多选；与已选图片合并（重复路径只留一份），已选录音照旧保留 */
async function chooseImageFiles() {
  if (!canChangeFiles() || !ensureConsent() || !requireH5Login(userStore.token, 'upload')) {
    return
  }
  busy.value = true
  try {
    // #ifndef H5
    const signed = await userStore.ensureLogin()
    if (!signed) {
      uni.showToast({ title: '请先登录后再上传', icon: 'none' })
      return
    }
    if (userStore.needsPhoneAuth) {
      routeToPhoneAuth()
      return
    }
    // #endif
    const slots = MAX_IMAGES - imageSelected.value.length
    if (slots <= 0) {
      uni.showToast({ title: `一次最多 ${MAX_IMAGES} 张图片`, icon: 'none' })
      return
    }
    const files = await chooseImages(slots)
    const merged = [...imageSelected.value]
    for (const file of files) {
      if (merged.length >= MAX_IMAGES || merged.some(item => item.path === file.path || (item.name === file.name && item.size === file.size))) {
        releaseChosenFile(file)
      }
      else {
        merged.push(file)
      }
    }
    pendingFiles.value = composePending(audioSelected.value, merged.slice(0, MAX_IMAGES))
  }
  catch (error) {
    if (error instanceof Error && error.message !== '已取消选择' && error.message) {
      uni.showToast({ title: error.message, icon: 'none' })
    }
  }
  finally {
    busy.value = false
  }
}

/** 录音本地预检：能解析出明确超长时先拦；解析不出（返回 null，如 WAV/AAC/分片/iCloud）放行交给服务端复核 */
async function checkAudioLimit(file: ChosenFile) {
  try {
    const duration = file.durationMs ?? await readAudioDurationMs(file)
    if (duration === null || !Number.isFinite(duration) || duration <= 0) {
      return true
    }
    file.durationMs = duration
    if (duration > MAX_AUDIO_SECONDS * 1000) {
      uni.showToast({ title: `录音超过 ${MAX_AUDIO_SECONDS / 60} 分钟上限，请换一段`, icon: 'none' })
      return false
    }
    return true
  }
  catch (error) {
    uni.showToast({ title: error instanceof Error ? error.message : '无法读取录音时长，请换文件', icon: 'none' })
    return false
  }
}

function removeFile(path: string) {
  if (!canChangeFiles()) {
    return
  }
  const file = pendingFiles.value.find(item => item.path === path)
  if (file) {
    releaseChosenFile(file)
  }
  pendingFiles.value = pendingFiles.value.filter(file => file.path !== path)
}

/**
 * 提交前的弹框题目：先问卷、再同意、最后才真正上传。
 * 题目来自 popup-questions 接口，前端不写死选项；加载失败时不打开问卷。
 */
const surveyVisible = ref(false)
const surveyAnswers = ref<SurveyPicks>({})
const surveyQuestions = ref<SurveyQuestion[]>([])
const pointsSummary = ref<PointsSummary | null>(null)
const sheetOpen = computed(() => sheetVisible.value || surveyVisible.value)

/** 本次提交的预计积分消耗（拿到积分概览后实时随待传文件重算） */
const costEstimate = computed(() => {
  if (!pointsSummary.value || pendingFiles.value.length === 0) {
    return null
  }
  return estimateQcCost(pendingFiles.value, pointsSummary.value)
})

async function refreshPoints(token: string) {
  if (!token) {
    return
  }
  try {
    const summary = await fetchPoints(token)
    if (token === userStore.token) {
      pointsSummary.value = summary
    }
  }
  catch {
    // 积分概览拉不到时不阻断流程，提交时由服务端最终校验
  }
}

async function openSurvey() {
  if (busy.value || pendingFiles.value.length === 0 || !ensureConsent() || !requireH5Login(userStore.token, 'upload')) {
    return
  }
  // #ifndef H5
  if (userStore.needsPhoneAuth) {
    routeToPhoneAuth()
    return
  }
  // #endif
  busy.value = true
  try {
    const [questions] = await Promise.all([
      fetchSurveyQuestions(userStore.token),
      refreshPoints(userStore.token),
    ])
    if (pendingFiles.value.length === 0) {
      return
    }
    surveyQuestions.value = questions
    // 题目或选项可能已更新：只保留仍然有效的旧选择，避免带着已不存在的选项提交
    const nextAnswers: SurveyPicks = {}
    for (const question of questions) {
      const picked = surveyAnswers.value[question.id]
      if (picked && question.options.some(option => option.key === picked)) {
        nextAnswers[question.id] = picked
      }
    }
    surveyAnswers.value = nextAnswers
    surveyVisible.value = true
  }
  catch {
    uni.showToast({ title: '题目加载失败，请稍后重试', icon: 'none' })
  }
  finally {
    busy.value = false
  }
}

function pickAnswer(questionId: string, option: string) {
  surveyAnswers.value = { ...surveyAnswers.value, [questionId]: option }
}

/** 问卷提交后才进入同意与积分确认弹层；取消不丢已选答案，回来还能看到。 */
function submitSurvey() {
  surveyVisible.value = false
  sheetVisible.value = true
  if (!pointsSummary.value && userStore.token) {
    void refreshPoints(userStore.token)
  }
}

async function confirmUpload() {
  const files = pendingFiles.value
  // 连点守卫：没有它，两次「同意并上传」会登记两个任务、扣两份积分
  if (files.length === 0 || busy.value) {
    return
  }
  if (!ensureConsent()) {
    sheetVisible.value = false
    return
  }
  if (!requireH5Login(userStore.token, 'upload')) {
    return
  }
  busy.value = true
  if (!(await userStore.ensureLogin())) {
    busy.value = false
    uni.showToast({ title: '请先登录后再上传', icon: 'none' })
    return
  }
  if (userStore.needsPhoneAuth) {
    busy.value = false
    sheetVisible.value = false
    routeToPhoneAuth()
    return
  }
  const token = userStore.token
  sheetVisible.value = false
  uploadPercent.value = null
  try {
    // 积分预检：按概览下发的费率估算本次要扣的积分，不够就不白传
    if (!await precheckPoints(files, token)) {
      busy.value = false
      return
    }
    const audio = audioSelected.value
    const images = imageSelected.value
    // 正式提交前再核一次录音时长：选完文件后本地状态可能已过期，别白传一次
    if (audio && !(await checkAudioLimit(audio))) {
      return
    }
    let audioUploadId: number | undefined
    const imageUploadIds: number[] = []
    if (audio) {
      uploadStage.value = '上传录音…'
      const response = await uploadAudio(audio, token, (percent) => {
        uploadPercent.value = percent
      })
      audioUploadId = response.id
    }
    if (images.length > 0) {
      uploadStage.value = '上传图片…'
      const responses = await uploadImages(images, token)
      responses.forEach((response) => {
        imageUploadIds.push(response.id)
      })
    }
    if (!audioUploadId && imageUploadIds.length === 0) {
      throw new ApiError(400, '没有可提交的文件，请重新上传')
    }
    uploadStage.value = '登记中…'
    const task = await submitAnalyze({
      audioUploadId,
      imageUploadIds,
      // 纯图片任务才需要说明 OCR 文本的说话人；有录音时后端忽略该参数
      speaker: audio ? undefined : speaker.value,
      popupAnswers: toPopupAnswers(surveyAnswers.value, surveyQuestions.value),
    }, token)
    uploadStage.value = ''
    sheetVisible.value = false
    files.forEach(releaseChosenFile)
    pendingFiles.value = []
    surveyAnswers.value = {}
    uni.showToast({ title: '上传成功', icon: 'success', duration: 1500 })
    scheduleOpenResult(task?.id ?? null)
  }
  catch (e) {
    uploadStage.value = ''
    uni.showToast({ title: messageOf(e), icon: 'none' })
  }
  finally {
    busy.value = false
  }
}

/** 积分预检：费率取不到或为 0 时放行（费用由服务端最终裁定） */
async function precheckPoints(files: ChosenFile[], token: string): Promise<boolean> {
  try {
    const points = await fetchPoints(token)
    pointsSummary.value = points
    const estimate = estimateQcCost(files, points)
    if (estimate.insufficient) {
      uni.showToast({ title: `本次需要 ${estimate.totalCost} 积分，当前可用 ${estimate.balance}，签到可得 ${estimate.checkinReward} 分`, icon: 'none', duration: 3000 })
      return false
    }
  }
  catch {
    // 概览拉不到时交给服务端在提交时校验（积分不足返回 400）
  }
  return true
}

/** 待跳转的定时器：这段等待里页面可能已被切走，不能把人弹到另一页去 */
let pageVisible = true
let jumpTimer: ReturnType<typeof setTimeout> | null = null

function cancelJump() {
  if (jumpTimer !== null) {
    clearTimeout(jumpTimer)
    jumpTimer = null
  }
}

/** 提示 + 跳转是一个动作：先给 toast 留出可见时间，再进新记录的详情页 */
function scheduleOpenResult(id: number | null) {
  if (!pageVisible) {
    return
  }
  cancelJump()
  jumpTimer = setTimeout(() => {
    jumpTimer = null
    if (!pageVisible) {
      return
    }
    if (id && id > 0) {
      uni.navigateTo({ url: `/pages/report/detail?id=${id}` })
      return
    }
    // 后端未返回记录 ID：回记录列表，不猜测最新一条属于本次提交
    uni.switchTab({ url: '/pages/history/index' })
  }, 900)
}

onShow(() => {
  pageVisible = true
})
// Tab 页切走不触发 onUnmounted：待跳转的定时器必须在这里撤掉
onHide(() => {
  pageVisible = false
  cancelJump()
})
onUnmounted(() => {
  pageVisible = false
  cancelJump()
  pendingFiles.value.forEach(releaseChosenFile)
})
</script>

<template>
  <page-meta :page-style="sheetOpen ? 'overflow: hidden;' : ''" />
  <view class="page">
    <StatusBar />

    <view class="greet greet-tight">
      <view class="greet-l">
        <text class="greet-hi">第一步</text>
        <text class="greet-who">把录音交给我</text>
      </view>
    </view>

    <UploadSelection
      :busy="busy"
      :upload-stage="uploadStage"
      :upload-percent="uploadPercent"
      :pending-files="pendingFiles"
      :pending-summary="pendingSummary"
      :sheet-visible="sheetVisible"
      :cost-estimate="costEstimate"
      @choose-audio="chooseFile"
      @choose-images="chooseImageFiles"
      @remove-file="removeFile"
      @show-consent="openSurvey"
      @confirm="confirmUpload"
      @cancel="sheetVisible = false"
    />

    <view v-if="!audioSelected && imageSelected.length > 0" class="speaker-pick">
      <text class="speaker-t">这批图片里的文字是谁说的？</text>
      <view class="speaker-opts">
        <view
          class="speaker-opt"
          :class="{ 'speaker-opt-on': speaker === 'agent' }"
          role="button"
          tabindex="0"
          @click="speaker = 'agent'"
        >
          <text>催收方</text>
        </view>
        <view
          class="speaker-opt"
          :class="{ 'speaker-opt-on': speaker === 'customer' }"
          role="button"
          tabindex="0"
          @click="speaker = 'customer'"
        >
          <text>被催收方</text>
        </view>
      </view>
    </view>

    <SurveySheet
      :visible="surveyVisible"
      :answers="surveyAnswers"
      :questions="surveyQuestions"
      @pick="pickAnswer"
      @submit="submitSurvey"
      @cancel="surveyVisible = false"
    />

    <view class="tip">
      <image class="tip-ic" :src="shieldSage" mode="widthFix" />
      <text class="tip-p">质检按积分计费；签到与邀请好友都能攒积分。</text>
    </view>

    <text class="note">
      <text class="note-line">递听不评价你的债务本身，</text>
      <text class="note-line">只判断通话里的话有没有说错。</text>
    </text>

  </view>
</template>

<style scoped>
.page {
  min-height: 100vh;
  padding-bottom: 40px;
  background: var(--bg);
}

.greet-tight {
  padding-bottom: 6px;
}

.speaker-pick {
  margin: 0 20px 14px;
  padding: 12px 14px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r-md, 10px);
}

.speaker-t {
  display: block;
  font-size: 13px;
  color: var(--ink-2);
}

.speaker-opts {
  display: flex;
  gap: 10px;
  margin-top: 8px;
}

.speaker-opt {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-height: 38px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: #fdfbf8;
}

.speaker-opt-on {
  background: var(--warm-soft);
  border-color: var(--warm);
}

.speaker-opt-on text {
  color: #b05526;
  font-weight: 600;
}
</style>
