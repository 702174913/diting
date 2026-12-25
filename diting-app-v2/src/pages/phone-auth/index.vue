<script setup lang="ts">
/**
 * 微信手机号授权页：未绑定手机号的用户无法使用核心功能。
 * 通过 open-type="getPhoneNumber" 获取 phoneCode，调用后端绑定并发放注册奖励。
 */
import { onHide, onLoad, onShareAppMessage, onShow, onUnload } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import StatusBar from '@/components/StatusBar.vue'
import logo from '@/static/logo.png'
import { useUserStore } from '@/stores/user'
import { fetchPoints } from '@/api/points'
import type { PointsSummary } from '@/types/api'
import { messageOf } from '@/utils/errors'
import { isJwtExpired } from '@/utils/jwt'
import { useShareContent } from '@/utils/share'

const userStore = useUserStore()
const busy = ref(false)
const loggingIn = ref(false)
const loginFailed = ref(false)
const errorText = ref('')
const points = ref<PointsSummary | null>(null)
let redirectTimer: ReturnType<typeof setTimeout> | null = null
let onLoadFinished = false
let rewardToken = ''
let rewardInFlight = false

const rewardText = computed(() => {
  const reward = points.value?.phoneRegisterReward
  if (typeof reward === 'number' && reward > 0) {
    return `首次授权手机号注册可得 +${reward} 积分，有效期 90 天。未完成手机号授权将无法上传质检、查看记录和使用积分功能。`
  }
  return '未完成手机号授权将无法上传质检、查看记录和使用积分功能。'
})

function clearRedirectTimer() {
  if (redirectTimer !== null) {
    clearTimeout(redirectTimer)
    redirectTimer = null
  }
}

function leavePage() {
  clearRedirectTimer()
  if (getCurrentPages().length > 1) {
    uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) })
  }
  else {
    uni.switchTab({ url: '/pages/home/index' })
  }
}

async function ensureWechatSession(): Promise<boolean> {
  if (userStore.token && !isJwtExpired(userStore.token)) {
    loginFailed.value = false
    return true
  }
  loggingIn.value = true
  try {
    const ok = await userStore.ensureLogin()
    loginFailed.value = !ok
    return ok
  }
  catch {
    loginFailed.value = true
    return false
  }
  finally {
    loggingIn.value = false
  }
}

async function loadReward() {
  const token = userStore.token
  if (!token || rewardInFlight || rewardToken === token) {
    return
  }
  rewardInFlight = true
  try {
    const summary = await fetchPoints(token)
    if (token === userStore.token) {
      points.value = summary
      rewardToken = token
    }
  }
  catch {
    // 奖励说明加载失败不影响授权流程
  }
  finally {
    rewardInFlight = false
  }
}

// #ifdef MP-WEIXIN
onShareAppMessage(useShareContent('/pages/home/index', '递听 · 那段通话，有人替你再听一遍'))
// #endif

onLoad(async () => {
  try {
    await ensureWechatSession()
    await loadReward()
  }
  finally {
    onLoadFinished = true
  }
})

onShow(() => {
  if (!onLoadFinished) {
    return
  }
  void loadReward()
})

onHide(clearRedirectTimer)
onUnload(clearRedirectTimer)

async function retryLogin() {
  if (loggingIn.value) {
    return
  }
  errorText.value = ''
  const ok = await ensureWechatSession()
  if (ok) {
    void loadReward()
  }
  else {
    errorText.value = '微信登录失败，请稍后重试'
  }
}

function dismissAndBrowse() {
  userStore.dismissPhoneAuth?.()
  leavePage()
}

function openTerms() {
  uni.navigateTo({ url: '/pages/consent/index' })
}

interface PhoneNumberEvent {
  detail?: {
    code?: string
    phoneCode?: string
    errMsg?: string
  }
}

async function submitPhoneCode(code: string) {
  if (busy.value || !code) {
    return
  }
  busy.value = true
  errorText.value = ''
  try {
    if (!userStore.token || isJwtExpired(userStore.token)) {
      const ok = await ensureWechatSession()
      if (!ok || !userStore.token) {
        errorText.value = '登录状态未就绪，请先点击重新登录'
        uni.showToast({ title: errorText.value, icon: 'none' })
        return
      }
    }
    await userStore.bindPhone(code)
    uni.showToast({ title: '手机号授权成功', icon: 'success', duration: 1200 })
    clearRedirectTimer()
    redirectTimer = setTimeout(() => {
      redirectTimer = null
      leavePage()
    }, 500)
  }
  catch (error) {
    errorText.value = messageOf(error)
    uni.showToast({ title: errorText.value, icon: 'none' })
  }
  finally {
    busy.value = false
  }
}

function onGetPhoneNumber(event: PhoneNumberEvent) {
  const detail = event?.detail ?? {}
  const code = detail.code || detail.phoneCode || ''
  if (!code) {
    const message = detail.errMsg || ''
    errorText.value = /cancel|deny/i.test(message)
      ? '需要授权手机号后才能继续使用'
      : '未获取到手机号授权，请重试'
    return
  }
  void submitPhoneCode(code)
}
</script>

<template>
  <view class="page">
    <StatusBar />

    <view class="phone-head">
      <view class="phone-logo-wrap">
        <image class="phone-logo" :src="logo" mode="aspectFit" />
      </view>
      <text class="phone-title">授权手机号后继续使用</text>
      <text class="phone-desc">{{ rewardText }}</text>
    </view>

    <view class="phone-actions">
      <button
        class="btn btn-main btn-block phone-btn"
        open-type="getPhoneNumber"
        :disabled="busy || loggingIn"
        @getphonenumber="onGetPhoneNumber"
      >
        {{ busy ? '授权中…' : '微信授权手机号' }}
      </button>
      <button
        v-if="loginFailed"
        class="btn btn-soft btn-block phone-secondary"
        :disabled="loggingIn"
        @click="retryLogin"
      >
        {{ loggingIn ? '登录中…' : '重新登录' }}
      </button>
      <button
        class="btn btn-soft btn-block phone-secondary"
        :disabled="busy"
        @click="dismissAndBrowse"
      >
        暂不授权，先逛逛
      </button>
      <text v-if="errorText" class="phone-error" role="alert">{{ errorText }}</text>
      <text class="phone-note">仅用于账号注册与登录验证，平台不会向第三方泄露你的手机号。</text>
      <text class="phone-terms" role="button" tabindex="0" @click="openTerms">查看服务与隐私条款</text>
    </view>
  </view>
</template>

<style scoped>
.page {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  padding: 0 24px 40px;
  background: var(--bg);
}

.phone-head {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 80px 0 32px;
  text-align: center;
}

.phone-logo-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 96px;
  height: 96px;
  border-radius: 50%;
  background: #ffffff;
  border: 1px solid var(--warm-line);
  box-shadow: var(--sh);
}

.phone-logo {
  width: 76px;
  height: 76px;
  border-radius: 50%;
}

.phone-title {
  display: block;
  margin-top: 22px;
  font-family: var(--serif);
  font-size: 22px;
  font-weight: 600;
  color: var(--ink);
}

.phone-desc {
  display: block;
  margin-top: 12px;
  font-size: 13px;
  line-height: 1.85;
  color: var(--ink-2);
}

.phone-actions {
  display: flex;
  flex-direction: column;
}

.phone-btn {
  min-height: 50px;
}

.phone-secondary {
  margin-top: 10px;
  min-height: 46px;
}

.phone-btn[disabled] {
  color: #fffaf6;
  background: linear-gradient(135deg, #e8c6ac, #d9b6a0);
  box-shadow: none;
}

.phone-error {
  display: block;
  margin-top: 12px;
  font-size: 12.5px;
  line-height: 1.7;
  color: #c23b22;
  text-align: center;
}

.phone-note {
  display: block;
  margin-top: 14px;
  font-size: 11.5px;
  line-height: 1.8;
  color: var(--ink-3);
  text-align: center;
}

.phone-terms {
  display: block;
  margin-top: 10px;
  font-size: 12.5px;
  color: #b05526;
  text-align: center;
}
</style>
